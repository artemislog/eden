# E.D.E.N. Studio trainer — 人物の LoRA を学習する（kohya-ss/sd-scripts、版を固定）。
# 使うときだけ `docker compose run --rm -T trainer python /opt/eden/train.py` で起こす。学習用の絵はコンテナの /tmp にだけ置き、終われば消える。
# 8GB のGPUで回すため: 本体を fp8、勾配チェックポイント、8bit AdamW、latent と文章のキャッシュ。
FROM python:3.12-slim-bookworm
ENV PIP_NO_CACHE_DIR=1 PYTHONUNBUFFERED=1 DEBIAN_FRONTEND=noninteractive HF_HOME=/models/.hf
RUN apt-get update && apt-get install -y --no-install-recommends git libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/*
ARG SDS_REF=v0.12.3
RUN git clone https://github.com/kohya-ss/sd-scripts.git /opt/sd-scripts && git -C /opt/sd-scripts checkout --quiet ${SDS_REF} && rm -rf /opt/sd-scripts/.git
WORKDIR /opt/sd-scripts
COPY requirements.lock.txt /opt/eden/requirements.lock.txt
RUN if [ -s /opt/eden/requirements.lock.txt ]; then \
      pip install --extra-index-url https://download.pytorch.org/whl/cu128 -r /opt/eden/requirements.lock.txt && pip install --no-deps -e .; \
    else \
      pip install --index-url https://download.pytorch.org/whl/cu128 torch==2.11.0 torchvision \
      && pip install -r requirements.txt && pip install bitsandbytes; \
    fi
COPY train.py /opt/eden/train.py
CMD ["python", "/opt/eden/train.py"]
