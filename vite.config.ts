import { defineConfig, type Plugin } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve, basename } from 'node:path'

// 按文件名扫描本机目录。静态资源随 JS 内联，成品可用 file:// 打开。
function archive(): Plugin {
  const dir = resolve('public/photos')
  const models = resolve('public/models')
  const id = 'virtual:gallery'
  return {
    name: 'local-gallery',
    resolveId(source) {
      if (source === id) return '\0' + id
    },
    load(source) {
      if (source !== '\0' + id) return
      const encode = (path: string) => {
        if (!existsSync(path)) return ''
        this.addWatchFile(path)
        return readFileSync(path, 'base64')
      }
      const photos = Object.fromEntries(
        readdirSync(dir, { withFileTypes: true })
          .filter((f) => f.isFile() && /\.(jpe?g|png|webp|avif|bmp|gif)$/i.test(f.name))
          .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }))
          .map((f) => [f.name, encode(resolve(dir, f.name))]),
      )
      return (
        'export const photos=' +
        JSON.stringify(photos) +
        ', room=' +
        JSON.stringify(encode(resolve(models, 'room.glb'))) +
        ', light=' +
        JSON.stringify(encode(resolve(models, 'lightmap.png'))) +
        ';'
      )
    },
    configureServer(server) {
      server.watcher.add([dir, models])
      server.watcher.on('all', (_, path) => {
        if (![dir, models].includes(resolve(path, '..')) || basename(path).startsWith('.')) return
        const mod = server.moduleGraph.getModuleById('\0' + id)
        if (mod) server.moduleGraph.invalidateModule(mod)
        server.ws.send({ type: 'full-reload' })
      })
    },
  }
}
export default defineConfig({
  base: './',
  publicDir: false,
  // 离线版「发布」默认要连接的服务器地址，例如 GALLERY_SITE=https://memory.example.cn npm run build
  define: { __GALLERY_SITE__: JSON.stringify(process.env.GALLERY_SITE || '') },
  plugins: [archive(), viteSingleFile()],
  build: { target: 'es2022', reportCompressedSize: false, chunkSizeWarningLimit: 150000 },
})
