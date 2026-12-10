"""E.D.E.N. Studio trainer: one character LoRA for the manga checkpoint.

Reads one JSON object on stdin:
  {"name": "...", "images": [base64 PNG/JPEG], "caption": "trigger, 1girl, solo, ...", "steps": 1000,
   "resolution": 768, "rank": 16, "learning_rate": 0.0002, "seed": 1}
Writes JSON lines on stdout: {"progress": 0..1, "stage": "..."} ... then {"done": true, "file": "eden/<name>.safetensors"} or {"error": "..."}.
The dataset lives only in /tmp inside this throw-away container.
"""
import base64
import json
import os
import re
import subprocess
import sys
import tempfile

CHECKPOINT = "/models/checkpoints/NoobAI-XL-v1.1.safetensors"
OUT_DIR = "/models/loras/eden"
NAME = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def say(**event):
    print(json.dumps(event, ensure_ascii=False), flush=True)


def main():
    job = json.loads(sys.stdin.read())
    name = job.get("name", "")
    if not NAME.match(name):
        return say(error="bad name")
    images = job.get("images") or []
    if len(images) < 4:
        return say(error="need at least 4 images")
    steps = max(50, min(4000, int(job.get("steps", 1000))))
    resolution = max(512, min(1024, int(job.get("resolution", 768))))
    work = tempfile.mkdtemp(prefix="eden-train-")
    img_dir = os.path.join(work, "img")
    os.makedirs(img_dir)
    grey = bool(job.get("grey"))
    for i, data in enumerate(images):
        path = os.path.join(img_dir, f"{i:03d}.png")
        with open(path, "wb") as f:
            f.write(base64.b64decode(data))
        if grey:  # 白黒原稿: 色かぶりを学ばないよう、学習前に白黒へそろえる
            from PIL import Image
            Image.open(path).convert("L").convert("RGB").save(path)
        with open(os.path.join(img_dir, f"{i:03d}.txt"), "w", encoding="utf-8") as f:
            f.write(job.get("caption", ""))
    with open(os.path.join(work, "dataset.toml"), "w", encoding="utf-8") as f:
        f.write(f"""[general]
caption_extension = ".txt"
shuffle_caption = false
keep_tokens = 1

[[datasets]]
resolution = {resolution}
batch_size = 1
enable_bucket = true
min_bucket_reso = 512
max_bucket_reso = 1024

  [[datasets.subsets]]
  image_dir = "{img_dir}"
  num_repeats = 1
""")
    os.makedirs(OUT_DIR, exist_ok=True)
    command = [sys.executable, "sdxl_train_network.py",
               "--pretrained_model_name_or_path", CHECKPOINT, "--dataset_config", os.path.join(work, "dataset.toml"),
               "--output_dir", OUT_DIR, "--output_name", name, "--save_model_as", "safetensors", "--save_precision", "bf16",
               "--network_module", "networks.lora", "--network_dim", str(int(job.get("rank", 16))), "--network_alpha", str(max(1, int(job.get("rank", 16)) // 2)),
               "--network_train_unet_only", "--cache_latents", "--cache_text_encoder_outputs", "--gradient_checkpointing",
               "--mixed_precision", "bf16", "--fp8_base", "--no_half_vae", "--sdpa",
               "--optimizer_type", "AdamW8bit", "--learning_rate", str(float(job.get("learning_rate", 0.0002))), "--lr_scheduler", "cosine",
               "--max_train_steps", str(steps), "--seed", str(int(job.get("seed", 1))), "--max_data_loader_n_workers", "0"]
    say(progress=0.0, stage="preparing")
    proc = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1, errors="replace")
    tail = []
    for line in proc.stdout:
        tail = (tail + [line.rstrip()])[-25:]
        for m in re.finditer(r"steps:\s*\d+%\|[^|]*\|\s*(\d+)/(\d+)", line):
            say(progress=round(int(m.group(1)) / max(1, int(m.group(2))), 4), stage="training")
        if "caching latents" in line.lower():
            say(progress=0.0, stage="caching")
    code = proc.wait()
    target = os.path.join(OUT_DIR, name + ".safetensors")
    if code != 0 or not os.path.exists(target):
        return say(error="training failed", log="\n".join(tail)[-3000:])
    say(done=True, file="eden/" + name + ".safetensors", size=os.path.getsize(target))


if __name__ == "__main__":
    main()
