import { networkInterfaces } from 'node:os'

// 收集本机所有可分享的地址：去掉回环、链路本地（fe80::/10）和唯一本地（fc00::/7）。
export function collectAddresses() {
  const ipv4 = new Set()
  const ipv6 = new Set()
  for (const list of Object.values(networkInterfaces())) {
    for (const item of list || []) {
      if (item.internal) continue
      const family = String(item.family)
      const address = item.address.split('%')[0]
      if (family === 'IPv4' || family === '4') {
        if (address.startsWith('169.254.')) continue
        ipv4.add(address)
      } else if (family === 'IPv6' || family === '6') {
        const lower = address.toLowerCase()
        if (/^fe[89ab]/.test(lower) || /^f[cd]/.test(lower)) continue
        ipv6.add(address)
      }
    }
  }
  return { ipv4: [...ipv4], ipv6: [...ipv6] }
}

export const ipv6Url = (address, port) => 'http://[' + address + ']:' + port + '/'
