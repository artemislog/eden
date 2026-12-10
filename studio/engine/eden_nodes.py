"""E.D.E.N. nodes for ComfyUI.

EdenLoadImageBase64: takes a PNG/JPEG as base64 text and returns IMAGE (+ MASK from alpha or a separate mask image).
Nothing is written to disk, so secret-mode pictures never land in ComfyUI's input folder.
Outputs go back through the core SaveImageWebsocket node (custom_nodes/websocket_image_save.py), also without disk writes.
"""
import base64
import io

import numpy as np
import torch
from PIL import Image, ImageOps


def _decode(data):
    image = Image.open(io.BytesIO(base64.b64decode(data)))
    return ImageOps.exif_transpose(image)


class EdenLoadImageBase64:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"data": ("STRING", {"multiline": True, "default": ""})},
                "optional": {"mask_data": ("STRING", {"multiline": True, "default": ""})}}

    RETURN_TYPES = ("IMAGE", "MASK")
    FUNCTION = "load"
    CATEGORY = "eden"

    def load(self, data, mask_data=""):
        image = _decode(data)
        rgb = np.asarray(image.convert("RGB")).astype(np.float32) / 255.0
        if mask_data:
            # 白 = 描き直す所
            mask_image = _decode(mask_data).convert("L").resize(image.size)
            mask = np.asarray(mask_image).astype(np.float32) / 255.0
        elif "A" in image.getbands():
            mask = 1.0 - np.asarray(image.getchannel("A")).astype(np.float32) / 255.0
        else:
            mask = np.zeros(rgb.shape[:2], dtype=np.float32)
        return (torch.from_numpy(rgb)[None,], torch.from_numpy(mask)[None,])

    @classmethod
    def IS_CHANGED(cls, data, mask_data=""):
        return hash((data[:64], len(data), mask_data[:64], len(mask_data)))


# ---- LoRA の置き場（models/loras/eden）: 学習したものを移す・持ち込む・一覧・削除 ----
import glob
import json
import os
import re
import shutil
import struct

try:
    import folder_paths
    from aiohttp import web
    from server import PromptServer

    LORA_DIR = os.path.join(folder_paths.models_dir, "loras", "eden")
    NAME = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

    def _path(name):
        if not NAME.match(name or ""):
            raise ValueError("bad name")
        return os.path.join(LORA_DIR, name + ".safetensors")

    def _is_safetensors(data):
        if len(data) < 16:
            return False
        size = struct.unpack("<Q", data[:8])[0]
        return 2 <= size < len(data) and data[8:9] == b"{"

    routes = PromptServer.instance.routes

    @routes.get("/eden/loras")
    async def eden_loras(request):
        os.makedirs(LORA_DIR, exist_ok=True)
        items = [{"name": os.path.basename(p)[:-12], "file": "eden/" + os.path.basename(p), "size": os.path.getsize(p), "mtime": os.path.getmtime(p)}
                 for p in glob.glob(os.path.join(LORA_DIR, "*.safetensors"))]
        return web.json_response({"loras": sorted(items, key=lambda x: -x["mtime"])})

    @routes.post("/eden/lora/adopt")
    async def eden_lora_adopt(request):
        # SaveLoRA は出力フォルダに書くので、いちばん新しいものを置き場へ移す
        body = await request.json()
        target = _path(body.get("name"))
        prefix = body.get("prefix", "")
        if not NAME.match(prefix):
            return web.json_response({"error": "bad prefix"}, status=400)
        found = sorted(glob.glob(os.path.join(folder_paths.get_output_directory(), "loras", "eden", prefix + "*.safetensors")), key=os.path.getmtime)
        if not found:
            return web.json_response({"error": "trained LoRA not found"}, status=404)
        os.makedirs(LORA_DIR, exist_ok=True)
        shutil.move(found[-1], target)  # 出力フォルダとモデル置き場は別のディスク（Docker のボリューム）
        for rest in found[:-1]:
            os.remove(rest)
        return web.json_response({"file": "eden/" + os.path.basename(target)})

    @routes.post("/eden/lora/upload")
    async def eden_lora_upload(request):
        target = _path(request.query.get("name"))
        data = await request.read()
        if not _is_safetensors(data):
            return web.json_response({"error": "not a safetensors file"}, status=400)
        os.makedirs(LORA_DIR, exist_ok=True)
        with open(target + ".part", "wb") as f:
            f.write(data)
        os.replace(target + ".part", target)
        return web.json_response({"file": "eden/" + os.path.basename(target)})

    @routes.post("/eden/lora/delete")
    async def eden_lora_delete(request):
        body = await request.json()
        removed = 0
        if body.get("prefix"):  # シークレット終了: その接頭辞のものを全部消す（出力フォルダの残りも）
            if not NAME.match(body["prefix"]):
                return web.json_response({"error": "bad prefix"}, status=400)
            for folder in (LORA_DIR, os.path.join(folder_paths.get_output_directory(), "loras", "eden")):
                for p in glob.glob(os.path.join(folder, body["prefix"] + "*.safetensors")):
                    os.remove(p)
                    removed += 1
        else:
            p = _path(body.get("name"))
            if os.path.exists(p):
                os.remove(p)
                removed = 1
        return web.json_response({"removed": removed})
except Exception as exc:  # ComfyUI の外（テストなど）では窓口を作らない
    print("[eden_nodes] LoRA routes unavailable:", exc)


NODE_CLASS_MAPPINGS = {"EdenLoadImageBase64": EdenLoadImageBase64}
NODE_DISPLAY_NAME_MAPPINGS = {"EdenLoadImageBase64": "E.D.E.N. Load Image (base64)"}
