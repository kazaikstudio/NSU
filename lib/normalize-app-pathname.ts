export function normalizeAppPathname(
  pathname: string | null | undefined,
  basePath = process.env.NEXT_PUBLIC_BASE_PATH || '',
) {
  const normalizedBasePath = basePath.replace(/\/+$/, '')
  let normalizedPathname = pathname || '/'

  if (
    normalizedBasePath &&
    (normalizedPathname === normalizedBasePath || normalizedPathname.startsWith(`${normalizedBasePath}/`))
  ) {
    normalizedPathname = normalizedPathname.slice(normalizedBasePath.length) || '/'
  }

  return normalizedPathname.replace(/\/+$/, '') || '/'
}
