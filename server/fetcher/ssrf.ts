import { lookup } from 'node:dns/promises'
import { BlockList, isIPv6 } from 'node:net'

// "This" network, loopback, private and link-local. Ranges left out on purpose, since refusing them
// would break setups in use: 100.64.0.0/10 (Tailscale) and 198.18.0.0/15 (fake addresses of proxies).
const PRIVATE_IPV4: [net: string, prefix: number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
]

// IPv6 prefixes followed by an IPv4 address: compatible, mapped, translated and NAT64. The address
// inside decides, not the prefix: on a network with NAT64, public IPv4 sites have such addresses too.
const IPV4_IN_IPV6 = ['::', '::ffff:', '::ffff:0:', '64:ff9b::']

const privateAddresses = new BlockList()
privateAddresses.addAddress('::1', 'ipv6')
privateAddresses.addSubnet('fc00::', 7, 'ipv6')
privateAddresses.addSubnet('fe80::', 10, 'ipv6')
for (const [net, prefix] of PRIVATE_IPV4) {
  privateAddresses.addSubnet(net, prefix, 'ipv4')
  for (const lead of IPV4_IN_IPV6) privateAddresses.addSubnet(`${lead}${net}`, 96 + prefix, 'ipv6')
  // 6to4 has the IPv4 address right after 2002:
  const hex = net.split('.').map(octet => Number(octet).toString(16).padStart(2, '0'))
  privateAddresses.addSubnet(`2002:${hex[0]}${hex[1]}:${hex[2]}${hex[3]}::`, 16 + prefix, 'ipv6')
}

function isPrivateIP(ip: string): boolean {
  // BlockList does not match an address with a zone (fe80::1%eth0)
  const address = ip.replace(/%.*$/, '')
  return privateAddresses.check(address, isIPv6(address) ? 'ipv6' : 'ipv4')
}

/** A URL that assertSafeUrl refuses. Not a network failure: do not retry it another way. */
export class BlockedUrlError extends Error {
  constructor(reason: string) {
    super(`Blocked URL: ${reason}`)
    this.name = 'BlockedUrlError'
  }
}

export async function assertSafeUrl(url: string): Promise<void> {
  const parsed = new URL(url)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BlockedUrlError(`disallowed protocol ${parsed.protocol}`)
  }
  if (process.env.ALLOW_PRIVATE_URLS === '1' || process.env.ALLOW_PRIVATE_URLS === 'true') {
    return
  }
  const hostname = parsed.hostname.replace(/\.$/, '')
  // Checked by name: browsers (FlareSolverr) send *.localhost to loopback without DNS, where our lookup fails
  if (/(^|\.)localhost$/.test(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new BlockedUrlError(`private hostname ${hostname}`)
  }
  // If hostname is already an IP literal, check directly
  if (/^[\d.]+$/.test(hostname) || hostname.startsWith('[')) {
    const ip = hostname.replace(/^\[|\]$/g, '')
    if (isPrivateIP(ip)) throw new BlockedUrlError(`private IP ${ip}`)
    return
  }
  // Resolve DNS and check every resulting IP: fetch may connect to any of them
  try {
    for (const { address } of await lookup(hostname, { all: true })) {
      if (isPrivateIP(address)) throw new BlockedUrlError(`${hostname} resolves to private IP ${address}`)
    }
  } catch (err) {
    if (err instanceof BlockedUrlError) throw err
    // DNS resolution failed — let the subsequent fetch handle it
  }
}

const MAX_REDIRECTS = 5
// Only actual redirect statuses per RFC 7231/7538.
// Excludes 300 (Multiple Choices) and 304 (Not Modified).
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

const CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization']

/** Whether credentials for one URL may go to the other: same origin, or the same host upgraded to https. */
function mayKeepCredentials(from: URL, to: URL): boolean {
  if (from.origin === to.origin) return true
  return from.protocol === 'http:' && to.protocol === 'https:'
    && from.hostname === to.hostname && from.port === '' && to.port === ''
}

function withoutCredentials(headers: HeadersInit | undefined): Headers {
  const kept = new Headers(headers)
  for (const name of CREDENTIAL_HEADERS) kept.delete(name)
  return kept
}

/**
 * fetch() that checks the URL and every redirect with assertSafeUrl. Like fetch(), it drops credentials
 * when a redirect leaves the origin, except for an upgrade to https. Unlike fetch(), it keeps the method
 * and the body on 301, 302 and 303: image uploads rely on it.
 */
export async function safeFetch(url: string, init?: RequestInit): Promise<Response> {
  await assertSafeUrl(url)
  let currentUrl = url
  let headers = init?.headers
  for (let i = 0; i < MAX_REDIRECTS; i++) {
    const res = await fetch(currentUrl, { ...init, headers, redirect: 'manual' })
    if (REDIRECT_STATUSES.has(res.status)) {
      const location = res.headers.get('location')
      if (!location) throw new Error(`Redirect without Location header from ${currentUrl}`)
      const next = new URL(location, currentUrl)
      if (!mayKeepCredentials(new URL(currentUrl), next)) headers = withoutCredentials(headers)
      currentUrl = next.href
      await assertSafeUrl(currentUrl)
      continue
    }
    return res
  }
  throw new Error(`Too many redirects (max ${MAX_REDIRECTS})`)
}
