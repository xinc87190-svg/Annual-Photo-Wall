import {
  DataTexture,
  DataUtils,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  MeshStandardMaterial,
  RGBAFormat,
  type Material,
  type Mesh,
} from 'three'

const intensity: Record<string, number> = {
  horn: 0.86,
  horn_inner: 0.57,
  polish: 0.92,
  brass: 0.7,
  enamel: 0.36,
  vinyl: 0.55,
  mahogany: 0.2,
}

// 光照图只保存漫反射。用一张小型线性 HDR 环境图补回金属随视角移动的高光。
// 正 X 是走廊尽头的窗，背后的木墙更暗，侧面与上方留几条柔和灯影。
function roomReflections() {
  const width = 256
  const height = 128
  const pixels = new Uint16Array(width * height * 4)
  const half = DataUtils.toHalfFloat
  for (let j = 0; j < height; j++) {
    const latitude = ((j + 0.5) / height - 0.5) * Math.PI
    const y = Math.sin(latitude)
    const radius = Math.cos(latitude)
    const ceiling = Math.max(y, 0)
    const pendant = 4.3 * Math.exp(-25 * (1 - y))
    for (let i = 0; i < width; i++) {
      const longitude = ((i + 0.5) / width - 0.5) * Math.PI * 2
      const x = radius * Math.cos(longitude)
      const z = radius * Math.sin(longitude)
      const daylight = x > 0
        ? 2.7 * Math.exp(-((z / 0.32) ** 6 + ((y - 0.09) / 0.25) ** 6))
        : 0
      const strip = z > 0
        ? 3.6 * Math.exp(-(((x - 0.34) / 0.13) ** 4 + ((y - 0.28) / 0.51) ** 4))
        : 2.4 * Math.exp(-(((x + 0.43) / 0.19) ** 4 + ((y - 0.15) / 0.45) ** 4))
      const warm = strip + pendant
      const offset = 4 * (j * width + i)
      pixels[offset] = half(0.14 + ceiling * 0.36 + daylight * 0.93 + warm)
      pixels[offset + 1] = half(0.084 + ceiling * 0.31 + daylight + warm * 0.83)
      pixels[offset + 2] = half(0.047 + ceiling * 0.26 + daylight * 1.06 + warm * 0.62)
      pixels[offset + 3] = half(1)
    }
  }
  const env = new DataTexture(pixels, width, height, RGBAFormat, HalfFloatType)
  env.colorSpace = LinearSRGBColorSpace
  env.mapping = EquirectangularReflectionMapping
  env.minFilter = env.magFilter = LinearFilter
  env.needsUpdate = true
  return env
}

export function finishGramophone(parts: Mesh[]) {
  const clones = new Map<Material, MeshStandardMaterial>()
  let env: DataTexture | undefined
  function finish(source: Material): Material {
    if (!(source instanceof MeshStandardMaterial)) return source
    const existing = clones.get(source)
    if (existing) return existing
    const value = intensity[source.name]
    if (!value) return source
    // GLB 中可能与展厅其他道具共用材质，保留原贴图和 lightMap，单独复制材质。
    const mat = source.clone()
    mat.envMap = env ??= roomReflections()
    mat.envMapIntensity = value
    clones.set(source, mat)
    return mat
  }
  for (const mesh of parts) {
    if (!mesh.name.startsWith('gramophone_')) continue
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(finish) : finish(mesh.material)
  }
}
