import { SITES } from './network';

export const THERMO_COLORS = ['#ef8a5a', '#f2c14e', '#e06a8a', '#7fd1c4', '#b79cf0', '#9ccb6a'];
export const PORT_COLORS = ['#5ec8e8', '#7fb4ff', '#46d6b8', '#c9a1ff', '#8fd07a', '#e8b45a'];

const thermoOrder = SITES.filter((s) => s.kind === 'thermo').map((s) => s.id);
const portOrder = SITES.filter((s) => s.kind === 'port').map((s) => s.id);

export function siteColor(siteId: string): string {
  const ti = thermoOrder.indexOf(siteId);
  if (ti >= 0) return THERMO_COLORS[ti % THERMO_COLORS.length];
  const pi = portOrder.indexOf(siteId);
  return PORT_COLORS[pi % PORT_COLORS.length];
}

export function siteShort(siteId: string): string {
  const s = SITES.find((x) => x.id === siteId);
  if (!s) return siteId;
  return s.label.split(' ')[0]; // 温-2 / 样-3
}

export function edgePoint(ax: number, ay: number, bx: number, by: number, u: number) {
  const x = ax + (bx - ax) * u;
  const y = ay + (by - ay) * u;
  const angle = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
  return { x, y, angle };
}
