// E.D.E.N. v3.0 — 作画エンジン（ComfyUI）に渡す手順（グラフ）を組み立てる。
// コマを描く／部分を描き直す／物を消す／言葉で直す（Kontext）。どれも結果は SaveImageWebsocket で受け取る。
export const MODELS = {
  checkpoint: 'NoobAI-XL-v1.1.safetensors',
  controlnet: 'controlnet-union-sdxl-promax.safetensors',
  upscale: 'RealESRGAN_x4plus_anime_6B.pth',
  inpaintHead: 'fooocus_inpaint_head.pth', inpaintPatch: 'inpaint_v26.fooocus.patch', lama: 'big-lama.pt',
  kontext: 'flux1-kontext-dev-Q4_K_M.gguf', t5: 't5xxl_fp8_e4m3fn_scaled.safetensors', clipL: 'clip_l.safetensors', ae: 'ae.safetensors',
};
// NoobAI-XL（eps）の推奨: Euler a、28手前後、CFG 5前後、約100万画素。
export const QUALITY = {
  draft: { steps: 24, cfg: 5, hires: null },
  final: { steps: 28, cfg: 5.5, hires: { scale: 1.5, denoise: 0.38, steps: 18 } },
};

function builder() {
  const nodes = {}; let n = 0;
  const add = (class_type, inputs) => { const id = String(++n); nodes[id] = { class_type, inputs }; return slot => [id, slot || 0]; };
  return { nodes, add };
}
const even = v => Math.max(64, Math.round(v / 8) * 8);

// コマを描く。
// o: { positive, negative, width, height, seed, quality, style?: {images:[b64], weight}, character?: {image:b64, weight}, trace?: {image:b64, strength, kind:'lineart'|'canny'} }
export function panelGraph(o) {
  const { nodes, add } = builder(), q = QUALITY[o.quality] || QUALITY.final;
  const ckpt = add('CheckpointLoaderSimple', { ckpt_name: MODELS.checkpoint });
  let model = ckpt(0), clip = ckpt(1);
  if (o.loras?.length) ({ model, clip } = withLoras(add, model, clip, o.loras)); // 人物の LoRA（顔を固定）
  // 参考の絵（画風）と人物の見本。IP-Adapter を順に重ねる。
  if (o.style?.images?.length || o.character?.image) {
    const loader = add('IPAdapterUnifiedLoader', { model, preset: 'PLUS (high strength)' });
    model = loader(0);
    const batch = images => images.map(data => add('EdenLoadImageBase64', { data })(0)).reduce((a, b) => add('ImageBatch', { image1: a, image2: b })(0));
    if (o.style?.images?.length) model = add('IPAdapterAdvanced', { model, ipadapter: loader(1), image: batch(o.style.images.slice(0, 4)), weight: o.style.weight ?? 0.7, weight_type: 'style transfer', combine_embeds: 'average', start_at: 0, end_at: 1, embeds_scaling: 'V only' })(0);
    if (o.character?.image) model = add('IPAdapterAdvanced', { model, ipadapter: loader(1), image: batch([o.character.image]), weight: o.character.weight ?? 0.3, weight_type: 'linear', combine_embeds: 'concat', start_at: 0, end_at: 0.55, embeds_scaling: 'V only' })(0);
  }
  let positive = add('CLIPTextEncode', { text: o.positive, clip })(0), negative = add('CLIPTextEncode', { text: o.negative, clip })(0);
  // なぞり: 下絵の線を取り出して、ControlNet（union）で形を保つ。
  if (o.trace?.image) {
    const source = add('ImageScale', { image: add('EdenLoadImageBase64', { data: o.trace.image })(0), upscale_method: 'lanczos', width: o.width, height: o.height, crop: 'center' })(0);
    const lines = o.trace.kind === 'canny' ? add('Canny', { image: source, low_threshold: 0.3, high_threshold: 0.7 })(0) : add('AnimeLineArtPreprocessor', { image: source, resolution: Math.max(o.width, o.height) })(0);
    const net = add('SetUnionControlNetType', { control_net: add('ControlNetLoader', { control_net_name: MODELS.controlnet })(0), type: 'canny/lineart/anime_lineart/mlsd' })(0);
    const applied = add('ControlNetApplyAdvanced', { positive, negative, control_net: net, image: lines, strength: o.trace.strength ?? 0.7, start_percent: 0, end_percent: 0.8, vae: ckpt(2) });
    positive = applied(0); negative = applied(1);
  }
  const first = add('KSampler', { model, seed: o.seed, steps: q.steps, cfg: q.cfg, sampler_name: 'euler_ancestral', scheduler: 'normal', positive, negative, latent_image: add('EmptyLatentImage', { width: o.width, height: o.height, batch_size: 1 })(0), denoise: 1 });
  let image = add('VAEDecode', { samples: first(0), vae: ckpt(2) })(0);
  // 清書: アニメ線向けの拡大で線を太らせずに大きくし、軽く描き直して細部を締める。
  if (q.hires) {
    const big = add('ImageUpscaleWithModel', { upscale_model: add('UpscaleModelLoader', { model_name: MODELS.upscale })(0), image })(0);
    const scaled = add('ImageScale', { image: big, upscale_method: 'lanczos', width: even(o.width * q.hires.scale), height: even(o.height * q.hires.scale), crop: 'disabled' })(0);
    const second = add('KSampler', { model, seed: o.seed + 1, steps: q.hires.steps, cfg: q.cfg, sampler_name: 'euler_ancestral', scheduler: 'normal', positive, negative, latent_image: add('VAEEncode', { pixels: scaled, vae: ckpt(2) })(0), denoise: q.hires.denoise });
    image = add('VAEDecode', { samples: second(0), vae: ckpt(2) })(0);
  }
  add('SaveImageWebsocket', { images: image });
  return nodes;
}

// LoRA をかける（人物ごと）。panelGraph の中で使う。
export function withLoras(add, model, clip, loras = []) {
  for (const l of loras) { const node = add('LoraLoader', { model, clip, lora_name: l.file, strength_model: l.strength ?? 0.85, strength_clip: l.strength ?? 0.85 }); model = node(0); clip = node(1); }
  return { model, clip };
}

// 部分を描き直す（Fooocus inpaint）。画面側で範囲を切り出し、描きやすい大きさにしてから渡す。白いマスク＝描き直す所。
export function inpaintGraph(o) {
  const { nodes, add } = builder();
  const ckpt = add('CheckpointLoaderSimple', { ckpt_name: MODELS.checkpoint });
  const source = add('EdenLoadImageBase64', { data: o.image, mask_data: o.mask });
  const mask = add('GrowMask', { mask: source(1), expand: 6, tapered_corners: true })(0);
  const filled = add('INPAINT_MaskedFill', { image: source(0), mask, fill: 'neutral', falloff: 0 })(0);
  const positive = add('CLIPTextEncode', { text: o.positive, clip: ckpt(1) })(0), negative = add('CLIPTextEncode', { text: o.negative, clip: ckpt(1) })(0);
  const encoded = add('INPAINT_VAEEncodeInpaintConditioning', { positive, negative, vae: ckpt(2), pixels: filled, mask });
  const patch = add('INPAINT_LoadFooocusInpaint', { head: MODELS.inpaintHead, patch: MODELS.inpaintPatch })(0);
  const model = add('INPAINT_ApplyFooocusInpaint', { model: ckpt(0), patch, latent: encoded(2) })(0);
  const sampled = add('KSampler', { model, seed: o.seed, steps: 26, cfg: 5, sampler_name: 'euler_ancestral', scheduler: 'normal', positive: encoded(0), negative: encoded(1), latent_image: encoded(3), denoise: o.denoise ?? 1 });
  add('SaveImageWebsocket', { images: add('VAEDecode', { samples: sampled(0), vae: ckpt(2) })(0) });
  return nodes;
}

// 物を消す（LaMa）。周りに合わせて埋めるだけで、新しく描かない。
export function eraseGraph(o) {
  const { nodes, add } = builder();
  const source = add('EdenLoadImageBase64', { data: o.image, mask_data: o.mask });
  const mask = add('GrowMask', { mask: source(1), expand: 8, tapered_corners: true })(0);
  add('SaveImageWebsocket', { images: add('INPAINT_InpaintWithModel', { inpaint_model: add('INPAINT_LoadInpaintModel', { model_name: MODELS.lama })(0), image: source(0), mask, seed: o.seed })(0) });
  return nodes;
}

// 言葉で直す（FLUX.1 Kontext dev）。指示は英語。絵全体の画風を保ったまま、言われた所だけを変える。
export function kontextGraph(o) {
  const { nodes, add } = builder();
  const unet = add('UnetLoaderGGUF', { unet_name: MODELS.kontext })(0);
  const clip = add('DualCLIPLoader', { clip_name1: MODELS.clipL, clip_name2: MODELS.t5, type: 'flux' })(0);
  const vae = add('VAELoader', { vae_name: MODELS.ae })(0);
  const image = add('FluxKontextImageScale', { image: add('EdenLoadImageBase64', { data: o.image })(0) })(0);
  const latent = add('VAEEncode', { pixels: image, vae })(0);
  const text = add('CLIPTextEncode', { text: o.instruction, clip })(0);
  const positive = add('FluxGuidance', { conditioning: add('ReferenceLatent', { conditioning: text, latent })(0), guidance: 2.5 })(0);
  const sampled = add('KSampler', { model: unet, seed: o.seed, steps: o.steps || 20, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive, negative: add('ConditioningZeroOut', { conditioning: text })(0), latent_image: latent, denoise: 1 });
  add('SaveImageWebsocket', { images: add('VAEDecode', { samples: sampled(0), vae })(0) });
  return nodes;
}
