import type { OverviewItem } from "@the-way-here/shared";
import { OVERVIEW_BASE_RADIUS } from "./overview-filter";

export const OVERVIEW_WIDTH = 1180;
export const OVERVIEW_HEIGHT = 700;
export const OVERVIEW_ROAD_WIDTH = 160;
export const OVERVIEW_PATH = "M120 110 L278 460 Q365 647 440 501 L505 375 Q581 228 656 375 L721 501 Q797 647 867 460 L998 110";
export const OVERVIEW_END = { x: 998, y: 110 };

export type OverviewStageInput = { id: string; short: string; range: string };
export type OverviewLayoutInput = {
  stages: OverviewStageInput[];
  items: OverviewItem[];
  asks: OverviewItem[];
  tiers: Map<string, number>;
};

export type OverviewLayout = {
  width: number;
  height: number;
  path: string;
  roadWidth: number;
  end: { x: number; y: number };
  bubbles: Array<{ id: string; x: number; y: number; radius: number; tier: number }>;
  asks: Array<{ id: string; x: number; y: number; radius: number }>;
  stages: Array<{ id: string; x: number; y: number; width: number; height: number }>;
  ticks: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  spans: Record<string, string>;
  stageSegments: Record<string, { t0: number; t1: number }>;
};

type Pt = { x: number; y: number };

function parsePath(d: string): Pt[] {
  const points: Pt[] = [];
  const tokens = d.match(/[MLQ]|-?\d+(?:\.\d+)?/g) || [];
  let index = 0;
  let command = "";
  let cursor: Pt = { x: 0, y: 0 };
  const number = () => Number(tokens[index++]);
  const push = (point: Pt) => points.push(point);
  const line = (to: Pt) => {
    const steps = Math.max(2, Math.ceil(Math.hypot(to.x - cursor.x, to.y - cursor.y) / 4));
    for (let at = 1; at <= steps; at += 1) {
      const f = at / steps;
      push({ x: cursor.x + (to.x - cursor.x) * f, y: cursor.y + (to.y - cursor.y) * f });
    }
    cursor = to;
  };
  const quad = (control: Pt, to: Pt) => {
    const steps = 80;
    for (let at = 1; at <= steps; at += 1) {
      const f = at / steps;
      const inv = 1 - f;
      push({
        x: inv * inv * cursor.x + 2 * inv * f * control.x + f * f * to.x,
        y: inv * inv * cursor.y + 2 * inv * f * control.y + f * f * to.y,
      });
    }
    cursor = to;
  };
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (/[MLQ]/.test(token)) {
      command = token;
      index += 1;
      if (command === "M") {
        cursor = { x: number(), y: number() };
        push(cursor);
      }
      continue;
    }
    if (command === "L") line({ x: number(), y: number() });
    else if (command === "Q") quad({ x: number(), y: number() }, { x: number(), y: number() });
    else index += 1;
  }
  return points;
}

function resample(points: Pt[], count: number): { samples: Pt[]; length: number } {
  const cumulative = [0];
  for (let at = 1; at < points.length; at += 1) {
    cumulative.push(cumulative[at - 1]! + Math.hypot(points[at]!.x - points[at - 1]!.x, points[at]!.y - points[at - 1]!.y));
  }
  const length = cumulative.at(-1) || 1;
  const samples: Pt[] = [];
  let cursor = 0;
  for (let at = 0; at <= count; at += 1) {
    const target = (length * at) / count;
    while (cursor < cumulative.length - 2 && cumulative[cursor + 1]! < target) cursor += 1;
    const span = cumulative[cursor + 1]! - cumulative[cursor]! || 1;
    const f = Math.min(1, Math.max(0, (target - cumulative[cursor]!) / span));
    const a = points[cursor]!;
    const b = points[cursor + 1] || a;
    samples.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
  }
  return { samples, length };
}

const RAW_PATH = parsePath(OVERVIEW_PATH);
const RESAMPLED = resample(RAW_PATH, 600);
const SAMPLES = RESAMPLED.samples;
const PATH_LENGTH = RESAMPLED.length;

function pointAt(t: number): { point: Pt; tangent: Pt } {
  const clamped = Math.min(1, Math.max(0, t));
  const at = clamped * 600;
  const index = Math.min(599, Math.floor(at));
  const f = at - index;
  const a = SAMPLES[index]!;
  const b = SAMPLES[index + 1]!;
  const prev = SAMPLES[Math.max(0, index - 2)]!;
  const next = SAMPLES[Math.min(600, index + 3)]!;
  const tx = next.x - prev.x;
  const ty = next.y - prev.y;
  const length = Math.hypot(tx, ty) || 1;
  return { point: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, tangent: { x: tx / length, y: ty / length } };
}

function nearestOnPath(x: number, y: number): { point: Pt; distance: number } {
  let best = SAMPLES[0]!;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let at = 0; at <= 600; at += 2) {
    const point = SAMPLES[at]!;
    const dx = point.x - x;
    const dy = point.y - y;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = point;
    }
  }
  return { point: best, distance: Math.sqrt(bestDistance) };
}

function pathBetween(fromT: number, toT: number): string {
  const from = Math.min(fromT, toT);
  const to = Math.max(fromT, toT);
  const steps = Math.max(2, Math.min(64, Math.ceil((to - from) * 160)));
  let d = "";
  for (let at = 0; at <= steps; at += 1) {
    const { point } = pointAt(from + ((to - from) * at) / steps);
    d += `${at ? "L" : "M"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
  }
  return d;
}

function rng(seed: number): () => number {
  let value = seed | 0;
  return () => {
    value = (value + 0x6D2B79F5) | 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function interleave<T>(items: T[], heavy: (item: T) => boolean): T[] {
  const a = items.filter(heavy);
  const b = items.filter((item) => !heavy(item));
  if (!a.length || !b.length) return items;
  const out: T[] = [];
  let bi = 0;
  a.forEach((item, index) => {
    out.push(item);
    while (bi < b.length && ((index + 1) * b.length) / a.length >= bi + 1) out.push(b[bi++]!);
  });
  while (bi < b.length) out.push(b[bi++]!);
  return out;
}

type Pin = { id: string; x: number; y: number; width: number; height: number };

function placePins(stages: OverviewStageInput[], segments: Record<string, { t0: number; t1: number }>): { pins: Pin[]; ticks: Array<{ x1: number; y1: number; x2: number; y2: number }> } {
  const pins: Pin[] = [];
  const ticks: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (const stage of stages) {
    const segment = segments[stage.id] || { t0: 0, t1: 1 };
    const anchor = pointAt((segment.t0 + segment.t1) / 2).point;
    const width = Math.min(176, Math.max(82, Math.max(stage.short.length * 13 + 26, stage.range.length * 7.2 + 26)));
    const height = 64;
    let best: Pin | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    const minX = width / 2 + 16;
    const maxX = Math.min(1018 - width / 2, OVERVIEW_WIDTH - width / 2 - 16);
    const minY = height / 2 + 14;
    const maxY = OVERVIEW_HEIGHT - height / 2 - 14;
    for (let cy = minY; cy <= maxY; cy += 10) {
      for (let cx = minX; cx <= maxX; cx += 10) {
        if (cx - width / 2 < 250 && cy + height / 2 > 440) continue;
        if (pins.some((pin) => Math.abs(pin.x - cx) < (pin.width + width) / 2 + 10 && Math.abs(pin.y - cy) < (pin.height + height) / 2 + 10)) continue;
        let clear = true;
        for (let at = 0; at <= 600; at += 6) {
          const point = SAMPLES[at]!;
          const dx = Math.max(Math.abs(point.x - cx) - width / 2, 0);
          const dy = Math.max(Math.abs(point.y - cy) - height / 2, 0);
          if (Math.hypot(dx, dy) < OVERVIEW_ROAD_WIDTH / 2 + 10) { clear = false; break; }
        }
        if (!clear) continue;
        const distance = Math.hypot(cx - anchor.x, cy - anchor.y);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { id: stage.id, x: cx, y: cy, width, height };
        }
      }
    }
    if (!best) best = { id: stage.id, x: Math.min(maxX, Math.max(minX, anchor.x)), y: Math.min(maxY, Math.max(minY, anchor.y - 130)), width, height };
    const nearest = nearestOnPath(best.x, best.y).point;
    const dx = nearest.x - best.x;
    const dy = nearest.y - best.y;
    const distance = Math.hypot(dx, dy) || 1;
    const ux = dx / distance;
    const uy = dy / distance;
    const edge = Math.min(Math.abs(ux) > 1e-3 ? best.width / 2 / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-3 ? best.height / 2 / Math.abs(uy) : Infinity);
    ticks.push({
      x1: nearest.x - ux * (OVERVIEW_ROAD_WIDTH / 2 + 4),
      y1: nearest.y - uy * (OVERVIEW_ROAD_WIDTH / 2 + 4),
      x2: best.x + ux * edge,
      y2: best.y + uy * edge,
    });
    pins.push(best);
  }
  return { pins, ticks };
}

export function layoutOverview(input: OverviewLayoutInput): OverviewLayout {
  const { stages, items, asks, tiers } = input;
  const radiiBase = items.map((item) => OVERVIEW_BASE_RADIUS[tiers.get(item.id) ?? 0] ?? 4.5);
  const usable = PATH_LENGTH * 0.9;
  const gaps = items.length * 4;
  let densityScale = 1;
  let radii = radiiBase.map((radius, index) => Math.max((tiers.get(items[index]!.id) ?? 0) === 0 ? 3.5 : 6, radius));
  for (let pass = 0; pass < 8; pass += 1) {
    const total = radii.reduce((sum, radius) => sum + radius * 2 + 4, 0);
    if (total <= usable) break;
    densityScale *= Math.max(0.55, Math.min(0.97, (usable - gaps) / Math.max(1, total - gaps)));
    radii = radiiBase.map((radius, index) => Math.max((tiers.get(items[index]!.id) ?? 0) === 0 ? 3.5 : 6, radius * densityScale));
  }

  const stageItems = new Map<string, OverviewItem[]>();
  for (const stage of stages) stageItems.set(stage.id, []);
  for (const item of items) {
    const list = stageItems.get(item.stageId) || [];
    list.push(item);
    stageItems.set(item.stageId, list);
  }
  const radiusOf = new Map(items.map((item, index) => [item.id, radii[index]!] as const));
  const stageWeights = stages.map((stage) => {
    const list = stageItems.get(stage.id) || [];
    if (!list.length) return 36;
    return Math.max(36, list.reduce((total, item) => total + (radiusOf.get(item.id) ?? 6) * 2 + 4, 0));
  });
  const totalWeight = stageWeights.reduce((total, value) => total + value, 0) || 1;
  const stageSegments: Record<string, { t0: number; t1: number }> = {};
  let cursorT = 0.035;
  const spanT = 0.93;
  stages.forEach((stage, index) => {
    const width = (stageWeights[index]! / totalWeight) * spanT;
    stageSegments[stage.id] = { t0: cursorT, t1: cursorT + width };
    cursorT += width;
  });

  const random = rng(23);
  const homes: Array<{ item: OverviewItem; radius: number; home: Pt }> = [];
  for (const stage of stages) {
    const segment = stageSegments[stage.id]!;
    const list = (stageItems.get(stage.id) || []).sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
    const ordered = interleave(list, (item) => (tiers.get(item.id) ?? 0) >= 2);
    if (!ordered.length) continue;
    const sizes = ordered.map((item) => (radiusOf.get(item.id) ?? 6) * 2 + 4);
    const total = sizes.reduce((sum, value) => sum + value, 0) || 1;
    const pad = Math.min(0.015, (segment.t1 - segment.t0) * 0.08);
    const innerFrom = segment.t0 + pad;
    const innerTo = segment.t1 - pad;
    let consumed = 0;
    ordered.forEach((item, index) => {
      const radius = radiusOf.get(item.id) ?? 6;
      const center = (consumed + sizes[index]! / 2) / total;
      consumed += sizes[index]!;
      const t = innerFrom + (innerTo - innerFrom) * center;
      const { point, tangent } = pointAt(t);
      const slack = Math.max(0, OVERVIEW_ROAD_WIDTH / 2 - radius - 4);
      const factor = radius <= 6 ? 0.18 + random() * 0.3 : 0.42 + random() * 0.42;
      const side = index % 2 ? 1 : -1;
      const offset = slack * factor * side;
      homes.push({ item, radius, home: { x: point.x - tangent.y * offset, y: point.y + tangent.x * offset } });
    });
  }

  const positions = homes.map(({ home, radius }) => ({
    x: home.x,
    y: home.y,
    homeX: home.x,
    homeY: home.y,
    radius,
  }));
  for (let iteration = 0; iteration < 260; iteration += 1) {
    for (let i = 0; i < positions.length; i += 1) {
      for (let j = i + 1; j < positions.length; j += 1) {
        const a = positions[i]!;
        const b = positions[j]!;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const distance = Math.hypot(dx, dy) || 0.01;
        const minimum = a.radius + b.radius + 6;
        if (distance < minimum) {
          const push = (minimum - distance) / 2 / distance;
          dx *= push;
          dy *= push;
          a.x -= dx; a.y -= dy;
          b.x += dx; b.y += dy;
        }
      }
    }
    for (const position of positions) {
      position.x += (position.homeX - position.x) * 0.015;
      position.y += (position.homeY - position.y) * 0.015;
      const nearest = nearestOnPath(position.x, position.y);
      const dx = position.x - nearest.point.x;
      const dy = position.y - nearest.point.y;
      const distance = Math.hypot(dx, dy) || 0.01;
      const max = Math.max(0, OVERVIEW_ROAD_WIDTH / 2 - position.radius - 4);
      if (distance > max) {
        position.x = nearest.point.x + (dx / distance) * max;
        position.y = nearest.point.y + (dy / distance) * max;
      }
      const endDx = position.x - OVERVIEW_END.x;
      const endDy = position.y - OVERVIEW_END.y;
      const endDistance = Math.hypot(endDx, endDy) || 0.01;
      const endMin = 34 + position.radius + 6;
      if (endDistance < endMin) {
        position.x = OVERVIEW_END.x + (endDx / endDistance) * endMin;
        position.y = OVERVIEW_END.y + (endDy / endDistance) * endMin;
      }
      position.x = Math.min(OVERVIEW_WIDTH - position.radius - 8, Math.max(position.radius + 8, position.x));
      position.y = Math.min(OVERVIEW_HEIGHT - position.radius - 8, Math.max(position.radius + 8, position.y));
    }
  }

  const bubbles = homes.map(({ item, radius }, index) => {
    const position = positions[index]!;
    return {
      id: item.id,
      x: Number(position.x.toFixed(1)),
      y: Number(position.y.toFixed(1)),
      radius: Number(radius.toFixed(2)),
      tier: tiers.get(item.id) ?? 0,
    };
  });

  const askRadius = asks.length <= 3 ? 28 : 23;
  const askLayout = asks.length <= 3
    ? asks.map((item, index) => {
      const step = asks.length <= 2 ? 110 : 96;
      const gap = asks.length > 1 ? Math.min(step, (OVERVIEW_HEIGHT - askRadius - 14 - 188) / (asks.length - 1)) : 0;
      return { id: item.id, x: 1082, y: Number((188 + index * gap).toFixed(1)), radius: askRadius };
    })
    : asks.map((item, index) => ({
      id: item.id,
      x: index % 2 ? 1122 : 1064,
      y: Number((188 + Math.floor(index / 2) * 92).toFixed(1)),
      radius: askRadius,
    }));

  const { pins, ticks } = placePins(stages, stageSegments);
  const spans: Record<string, string> = {};
  for (const item of items) {
    if (item.stageIds.length < 2) continue;
    const involved = stages
      .map((stage, index) => ({ stage, index }))
      .filter(({ stage }) => item.stageIds.includes(stage.id));
    if (involved.length < 2) continue;
    const first = involved[0]!;
    const last = involved.at(-1)!;
    const from = stageSegments[first.stage.id]!;
    const to = stageSegments[last.stage.id]!;
    spans[item.id] = pathBetween((from.t0 + from.t1) / 2, (to.t0 + to.t1) / 2);
  }

  return {
    width: OVERVIEW_WIDTH,
    height: OVERVIEW_HEIGHT,
    path: OVERVIEW_PATH,
    roadWidth: OVERVIEW_ROAD_WIDTH,
    end: OVERVIEW_END,
    bubbles,
    asks: askLayout,
    stages: pins.map((pin) => ({ id: pin.id, x: pin.x, y: pin.y, width: pin.width, height: pin.height })),
    ticks,
    spans,
    stageSegments,
  };
}

/** 气泡里能放下的两三行字：按字宽折行，放不下就截断，完整标题留在悬停预览和阅读侧页里。 */
export function overviewBubbleLines(text: string, tier: number, radius: number, scale: number): { lines: string[]; fontSize: number } | undefined {
  if (tier <= 1) return undefined;
  if (radius * scale < 7) return undefined;
  const fontSize = Math.min(15, Math.max(9.5, radius * scale * (tier >= 4 ? 0.3 : tier === 3 ? 0.34 : 0.42)));
  const maxWidth = (radius * scale * 1.62) / fontSize;
  const width = (value: string) => [...value].reduce((sum, character) => sum + (/[\u3000-\u9fff\uff00-\uffef]/.test(character) ? 1 : character === " " ? 0.32 : 0.56), 0);
  const withSpaces = /\s/.test(text);
  const tokens = withSpaces ? text.trim().split(/\s+/) : [...text];
  const cut = (token: string) => {
    let value = "";
    for (const character of token) {
      if (width(value + character) > maxWidth) break;
      value += character;
    }
    return value || token.slice(0, 1);
  };
  const lines: string[] = [];
  let line = "";
  let overflow = false;
  for (const token of tokens) {
    const separator = withSpaces && line ? " " : "";
    if (width(line + separator + token) <= maxWidth) {
      line += separator + token;
      continue;
    }
    if (line) {
      lines.push(line);
      line = "";
      if (lines.length >= 2) { overflow = true; break; }
    }
    if (width(token) <= maxWidth) line = token;
    else {
      line = cut(token);
      overflow = true;
      break;
    }
  }
  if (!overflow && line) {
    if (lines.length < 2) lines.push(line);
    else overflow = true;
  } else if (overflow && line) {
    lines.push(line);
  }
  if (overflow) {
    let last = lines.pop() ?? "";
    while (last.length > 1 && width(`${last}…`) > maxWidth) last = last.slice(0, -1);
    lines.push(`${last}…`);
  } else if (!withSpaces && lines.length === 2) {
    const characters = [...lines.join("")];
    const half = Math.ceil(characters.length / 2);
    lines[0] = characters.slice(0, half).join("");
    lines[1] = characters.slice(half).join("");
  }
  return lines.length ? { lines: lines.slice(0, 2), fontSize } : undefined;
}
