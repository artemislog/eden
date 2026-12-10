"""E.D.E.N. Studio worker: local image / short-video generation with diffusers.

Newline-delimited JSON over stdin/stdout (same style as tts/worker.py).
  {"id","op":"image","repo","prompt","negative","width","height","steps","guidance","seed","out",
   "refs":[base64 images, optional],"ref_mode":"style"|"strong","mono":bool}  -> {"id","file","ref_used"} or {"id","png"(base64),"ref_used"}
  {"id","op":"animate","repo","adapter","prompt","negative","frames","steps","guidance","seed","out"} -> {"id","file"}
  {"id","op":"unload"} -> {"id","ok":true}
Progress lines: {"id","progress":0..1,"stage":"..."}.
Nothing is logged to disk here. When "out" is null the image is returned in memory only (secret mode).
"""
from __future__ import annotations

import base64
import gc
import io
import json
import sys

import torch

state = {"key": None, "pipe": None}


def emit(payload: dict) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def unload() -> None:
    state["pipe"] = None
    state["key"] = None
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def load_kwargs():
    return {"torch_dtype": torch.float16 if torch.cuda.is_available() else torch.float32, "use_safetensors": True}


def from_pretrained(cls, repo, **extra):
    kwargs = {**load_kwargs(), **extra}
    try:
        return cls.from_pretrained(repo, variant="fp16", **kwargs)
    except Exception:
        return cls.from_pretrained(repo, **kwargs)


def place(pipe):
    if not torch.cuda.is_available():
        return pipe
    # 8 GB VRAM: move sub-models to the GPU only while they run.
    pipe.enable_model_cpu_offload()
    try:
        pipe.vae.enable_tiling()
        pipe.vae.enable_slicing()
    except Exception:
        pass
    return pipe


IP_REPO = "h94/IP-Adapter"  # 参考画像の画風を引き継ぐための公開アダプタ（初回だけ取得、約3GB）


TRACE_REPO = "diffusers/controlnet-canny-sdxl-1.0-mid"  # 下絵・スクリーンショットの線をなぞるための公開ControlNet（SDXL用、約550MB）


def edge_map(image, width, height):
    """下絵の線を取り出す（白い線・黒い地）。絵は枠いっぱいに切り抜いて合わせる。"""
    from PIL import Image, ImageFilter, ImageOps
    fitted = ImageOps.fit(image.convert("RGB"), (width, height), Image.LANCZOS)
    try:
        import cv2
        import numpy as np
        grey = cv2.cvtColor(np.array(fitted), cv2.COLOR_RGB2GRAY)
        edges = cv2.Canny(cv2.GaussianBlur(grey, (3, 3), 0), 80, 180)
        return Image.fromarray(np.stack([edges] * 3, axis=-1))
    except Exception:
        edges = fitted.convert("L").filter(ImageFilter.FIND_EDGES).point(lambda v: 255 if v > 48 else 0)
        return edges.convert("RGB")


def image_pipe(repo: str, with_ref: bool = False, with_trace: bool = False):
    """Returns (pipe, ref_ready, trace_ready). with_ref attaches the IP-Adapter, with_trace a ControlNet; if either cannot be loaded we fall back without it."""
    key = ("image", repo, bool(with_ref), bool(with_trace))
    if state["key"] != key:
        unload()
        from diffusers import AutoPipelineForText2Image
        pipe = None
        if with_trace:
            try:
                from diffusers import ControlNetModel
                control = from_pretrained(ControlNetModel, TRACE_REPO)
                pipe = from_pretrained(AutoPipelineForText2Image, repo, controlnet=control)
                if "ControlNet" not in pipe.__class__.__name__:
                    raise RuntimeError("no controlnet pipeline for this model")
            except Exception:
                pipe = None
                gc.collect()
                key = ("image", repo, bool(with_ref), False)  # SDXL以外・取得できないときは、なぞらずに描く
        if pipe is None:
            pipe = from_pretrained(AutoPipelineForText2Image, repo)
        try:
            pipe.safety_checker = None
        except Exception:
            pass
        if with_ref:
            xl = "XL" in pipe.__class__.__name__
            try:
                pipe.load_ip_adapter(IP_REPO, subfolder="sdxl_models" if xl else "models",
                                     weight_name="ip-adapter_sdxl_vit-h.safetensors" if xl else "ip-adapter_sd15.safetensors",
                                     image_encoder_folder="models/image_encoder")
            except Exception:
                key = ("image", repo, False, key[3])  # 取得できないとき（初回がオフライン等）は、文字の指示だけで描く
        state["pipe"], state["key"] = place(pipe), key
    return state["pipe"], state["key"][2], state["key"][3]


def ref_scale(pipe, mode: str):
    xl = "XL" in pipe.__class__.__name__
    if mode == "strong":   # 構図や人物の見た目まで寄せる
        return 0.75 if xl else 0.8
    if xl:                 # 画風だけ（線・陰影・質感）を引き継ぎ、構図は依頼の内容に従う
        return {"up": {"block_0": [0.0, 1.0, 0.0]}}
    return 0.55


def load_refs(items):
    from PIL import Image
    images = []
    for item in (items or [])[:8]:
        try:
            image = Image.open(io.BytesIO(base64.b64decode(item))).convert("RGB")
            image.thumbnail((1024, 1024))
            images.append(image)
        except Exception:
            pass
    return images


def to_mono(image):
    """白黒原稿に仕上げる: 階調は残し（スクリーントーンの濃淡）、白と黒を締める。"""
    from PIL import ImageEnhance, ImageOps
    grey = ImageOps.autocontrast(image.convert("L"), cutoff=(1, 1))
    return ImageEnhance.Contrast(grey).enhance(1.15)


def animate_pipe(repo: str, adapter: str):
    key = ("animate", repo, adapter)
    if state["key"] != key:
        unload()
        from diffusers import AnimateDiffPipeline, DDIMScheduler, MotionAdapter
        motion = MotionAdapter.from_pretrained(adapter, torch_dtype=load_kwargs()["torch_dtype"])
        pipe = from_pretrained(AnimateDiffPipeline, repo, motion_adapter=motion)
        pipe.scheduler = DDIMScheduler.from_config(pipe.scheduler.config, clip_sample=False, timestep_spacing="linspace", beta_schedule="linear", steps_offset=1)
        try:
            pipe.safety_checker = None
        except Exception:
            pass
        state["pipe"], state["key"] = place(pipe), key
    return state["pipe"]


def generator(seed):
    g = torch.Generator(device="cpu")
    g.manual_seed(int(seed) if seed is not None else int(torch.randint(0, 2**31 - 1, (1,)).item()))
    return g


def on_step(request_id, steps):
    def callback(pipe, step, timestep, kwargs):
        emit({"id": request_id, "progress": round(min(1.0, (step + 1) / max(1, steps)), 3), "stage": "generating"})
        return kwargs
    return callback


def clamp(value, low, high, default):
    try:
        return max(low, min(high, int(value)))
    except Exception:
        return default


emit({"type": "ready", "cuda": torch.cuda.is_available(), "torch": torch.__version__})
for raw in sys.stdin:
    request_id = None
    try:
        request = json.loads(raw)
        request_id = request.get("id")
        op = request.get("op")
        if op == "unload":
            unload()
            emit({"id": request_id, "ok": True})
            continue
        prompt = str(request.get("prompt", "")).strip()[:1500]
        if not prompt:
            raise ValueError("prompt is required")
        negative = str(request.get("negative", "")).strip()[:1000] or None
        steps = clamp(request.get("steps"), 1, 50, 20)
        guidance = float(request.get("guidance", 6.0))
        emit({"id": request_id, "progress": 0, "stage": "loading"})
        if op == "image":
            refs = load_refs(request.get("refs"))
            trace = load_refs([request["trace"]]) if request.get("trace") else []
            pipe, ref_ready, trace_ready = image_pipe(str(request["repo"]), bool(refs), bool(trace))
            width = clamp(request.get("width"), 256, 1344, 768) // 8 * 8
            height = clamp(request.get("height"), 256, 1344, 768) // 8 * 8
            extra = {}
            if trace and trace_ready:
                extra.update(image=edge_map(trace[0], width, height), controlnet_conditioning_scale=float(request.get("trace_strength", 0.75)), control_guidance_end=0.85)
            if refs and ref_ready:
                pipe.set_ip_adapter_scale(ref_scale(pipe, str(request.get("ref_mode", "style"))))
                extra["ip_adapter_image"] = [refs]  # 1つのアダプタに複数の参考画像
            image = pipe(prompt=prompt, negative_prompt=negative if guidance > 0 else None, width=width, height=height, num_inference_steps=steps,
                         guidance_scale=guidance, generator=generator(request.get("seed")), callback_on_step_end=on_step(request_id, steps), **extra).images[0]
            if request.get("mono"):
                image = to_mono(image)
            used, traced = bool(refs and ref_ready), bool(trace and trace_ready)
            if request.get("out"):
                image.save(request["out"])
                emit({"id": request_id, "file": request["out"], "ref_used": used, "traced": traced})
            else:
                buffer = io.BytesIO()
                image.save(buffer, format="PNG")
                emit({"id": request_id, "png": base64.b64encode(buffer.getvalue()).decode("ascii"), "ref_used": used, "traced": traced})
        elif op == "animate":
            from diffusers.utils import export_to_video
            pipe = animate_pipe(str(request["repo"]), str(request["adapter"]))
            frames = clamp(request.get("frames"), 8, 24, 16)
            size = clamp(request.get("width"), 256, 512, 512) // 8 * 8
            result = pipe(prompt=prompt, negative_prompt=negative, num_frames=frames, width=size, height=size, num_inference_steps=steps,
                          guidance_scale=guidance, generator=generator(request.get("seed")), callback_on_step_end=on_step(request_id, steps))
            export_to_video(result.frames[0], request["out"], fps=8)
            emit({"id": request_id, "file": request["out"]})
        else:
            raise ValueError("unknown op")
    except Exception as exc:
        if "out of memory" in str(exc).lower():
            unload()
        emit({"id": request_id, "error": str(exc)[:500]})
