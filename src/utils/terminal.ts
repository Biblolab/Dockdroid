export function buildTerminalWsUrl(
  baseUrl: string,
  containerId: string,
  options: { shell: string; user?: string; envId?: string | null },
): string {
  const wsBase = baseUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
  const url = new URL(`${wsBase}/api/containers/${encodeURIComponent(containerId)}/exec`);
  const params = new URLSearchParams();
  params.set('shell', options.shell);
  const user = options.user?.trim();
  if (user) params.set('user', user);
  if (options.envId) params.set('envId', options.envId);
  return `${url.toString()}?${params.toString()}`;
}

export function calculateTerminalSize(
  viewportWidth: number,
  viewportHeight: number,
  cellWidth: number,
  cellHeight: number,
): { cols: number; rows: number } {
  if (
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    !Number.isFinite(cellWidth) ||
    !Number.isFinite(cellHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    cellWidth <= 0 ||
    cellHeight <= 0
  ) {
    return { cols: 80, rows: 24 };
  }
  return {
    cols: Math.max(24, Math.floor(viewportWidth / cellWidth)),
    rows: Math.max(10, Math.floor(viewportHeight / cellHeight)),
  };
}
