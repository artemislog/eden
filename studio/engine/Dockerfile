# E.D.E.N. Studio engine — ComfyUI（版を固定）と、漫画づくりに使う拡張。
# GPU は Docker Desktop（WSL2）+ NVIDIA ドライバ経由。モデルは名前付きボリューム eden-public-studio-models に置く（イメージに含めない）。
# 再現性: ComfyUI はタグ、拡張はコミットで固定。Python 依存は requirements.lock.txt（初回ビルド後に固定したもの）を使う。
FROM python:3.12-slim-bookworm

ENV PIP_NO_CACHE_DIR=1 PYTHONUNBUFFERED=1 DEBIAN_FRONTEND=noninteractive \
    HF_HOME=/opt/comfyui/models/.hf \
    AUX_ANNOTATOR_CKPTS_PATH=/opt/comfyui/models/annotators
RUN apt-get update && apt-get install -y --no-install-recommends git libgl1 libglib2.0-0 ffmpeg curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

ARG COMFY_REF=v0.45.0
ARG AUX_REF=c2655d2970d8
ARG IPADAPTER_REF=a0f451a5113c
ARG INPAINT_REF=5b7681746fe1
ARG GGUF_REF=6ea2651e7df6
WORKDIR /opt
RUN git clone https://github.com/comfyanonymous/ComfyUI.git comfyui && git -C comfyui checkout --quiet ${COMFY_REF} \
 && cd comfyui/custom_nodes \
 && git clone https://github.com/Fannovel16/comfyui_controlnet_aux.git && git -C comfyui_controlnet_aux checkout --quiet ${AUX_REF} \
 && git clone https://github.com/cubiq/ComfyUI_IPAdapter_plus.git && git -C ComfyUI_IPAdapter_plus checkout --quiet ${IPADAPTER_REF} \
 && git clone https://github.com/Acly/comfyui-inpaint-nodes.git && git -C comfyui-inpaint-nodes checkout --quiet ${INPAINT_REF} \
 && git clone https://github.com/city96/ComfyUI-GGUF.git && git -C ComfyUI-GGUF checkout --quiet ${GGUF_REF} \
 && rm -rf */.git

# Python 依存。lock があればそれだけを入れる（どのPCでも同じ版）。無ければ torch を固定して緩く入れる（lock を作る初回だけ）。
COPY requirements.lock.txt /opt/eden/requirements.lock.txt
RUN if [ -s /opt/eden/requirements.lock.txt ]; then \
      pip install --extra-index-url https://download.pytorch.org/whl/cu128 -r /opt/eden/requirements.lock.txt; \
    else \
      pip install --index-url https://download.pytorch.org/whl/cu128 torch==2.11.0 torchvision torchaudio \
      && pip install -r comfyui/requirements.txt \
      && pip install -r comfyui/custom_nodes/comfyui_controlnet_aux/requirements.txt \
      && pip install -r comfyui/custom_nodes/ComfyUI-GGUF/requirements.txt \
      && pip install opencv-python-headless gguf; \
    fi

# E.D.E.N. の部品: 画像をファイルにせずに受け取るノード（シークレットでも何も残さない）と、モデル取得スクリプト。
COPY eden_nodes.py /opt/comfyui/custom_nodes/eden_nodes.py
COPY fetch_models.py models.json /opt/eden/

WORKDIR /opt/comfyui
EXPOSE 8188
CMD ["python", "main.py", "--listen", "0.0.0.0", "--port", "8188", "--disable-auto-launch", "--preview-method", "none", "--disable-metadata"]
