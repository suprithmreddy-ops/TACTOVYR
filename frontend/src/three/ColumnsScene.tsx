import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { Geometry } from "../lib/types";
import { clearGroup, COLOURS, disposeTree, label, type View } from "./board";
import { cellCenter, ease } from "./model";
import { SceneFrame } from "./SceneFrame";
import { useBoard } from "./useBoard";

export interface ColumnSet {
  /** Columns in this set; value is a share from 0 to 1 (or a count when `max` is given). */
  cells: { cx: number; cy: number; value: number }[];
  colour: { low: number; high: number };
  /** Shift inside the square, in parts of the square, so two sets can stand side by side. */
  offset?: number;
  /** Width of a column as a part of the square. */
  width?: number;
}

export interface Marker {
  cx: number;
  cy: number;
  cellCm: number;
  text: string;
  /** Height of the column under the marker, so the tag sits on top of it. */
  value: number;
}

interface Props {
  geometry: Geometry;
  cellCm: number;
  sets: ColumnSet[];
  /** The value that reaches full height. */
  max: number;
  markers: Marker[];
  label: string;
  /** Turn slowly on its own (left off when reduced motion is asked for). */
  spin?: boolean;
  quiet?: boolean;
  view?: View;
}

interface Entry {
  set: number;
  cx: number;
  cy: number;
  height: number;
  target: number;
  shade: number;
}

const DEFAULT_VIEW: View = { az: -0.45, el: 0.78, dist: 1.6 };
/** A column for every round stands this share of the map's width tall. */
const FULL_SHARE = 0.22;
const BASE = 0.35;

/** Square-root scale: a spot used in a quarter of rounds stands half as tall as one used in every round, so quieter spots still show. */
function level(value: number, max: number) {
  return Math.sqrt(Math.max(0, Math.min(1, value / Math.max(max, 1e-9))));
}

function heightOf(value: number, max: number, span: number) {
  return 0.6 + level(value, max) * span * FULL_SHARE;
}

/** Columns standing on the map model: taller where something happened more often. */
export function ColumnsScene({ geometry, cellCm, sets, max, markers, label: aria, spin = false, quiet = false, view }: Props) {
  const { host, board, failed } = useBoard();
  const [span, setSpan] = useState<number | null>(null);
  const home = useRef<View>(view ?? DEFAULT_VIEW);
  useEffect(() => {
    home.current = view ?? DEFAULT_VIEW;
  });

  useEffect(() => {
    if (!board) return;
    const model = board.setMap(geometry, 1);
    setSpan(model?.span ?? null);
    board.look(home.current);
  }, [board, geometry]);

  useEffect(() => {
    if (!board) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    board.setSpin(spin && !reduced);
  }, [board, spin]);

  // Columns ease to their new heights when the data changes, so a playing clock reads as movement.
  const cols = useRef<{ meshes: Map<number, THREE.InstancedMesh>; entries: Map<string, Entry>; frame: number; last: number }>({
    meshes: new Map(),
    entries: new Map(),
    frame: 0,
    last: 0,
  });

  useEffect(() => {
    const state = cols.current;
    if (!board || span === null) return;
    clearGroup(board.content);
    state.meshes.clear();
    state.entries.clear();
    return () => cancelAnimationFrame(state.frame);
  }, [board, span, geometry]);

  useEffect(() => {
    const state = cols.current;
    if (!board || span === null) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const size = cellCm / 100;
    for (const e of state.entries.values()) e.target = 0;
    sets.forEach((set, si) => {
      for (const c of set.cells) {
        const key = `${si}:${c.cx},${c.cy}`;
        const e = state.entries.get(key) ?? { set: si, cx: c.cx, cy: c.cy, height: 0, target: 0, shade: 0 };
        e.target = heightOf(c.value, max, span);
        e.shade = level(c.value, max);
        if (reduced) e.height = e.target;
        state.entries.set(key, e);
      }
    });

    const draw = () => {
      const m = new THREE.Matrix4();
      const colour = new THREE.Color();
      const bySet = new Map<number, Entry[]>();
      for (const e of state.entries.values()) if (e.height > 0.01) bySet.set(e.set, [...(bySet.get(e.set) ?? []), e]);
      sets.forEach((set, si) => {
        const list = bySet.get(si) ?? [];
        let mesh = state.meshes.get(si);
        if (!mesh || mesh.instanceMatrix.count < list.length) {
          if (mesh) {
            board.content.remove(mesh);
            disposeTree(mesh);
          }
          const width = size * (set.width ?? 0.86);
          mesh = new THREE.InstancedMesh(
            new THREE.BoxGeometry(width, 1, width),
            new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 }),
            Math.max(64, Math.ceil(list.length * 1.5)),
          );
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          // Instances move every frame, so the whole-mesh bounds used for culling would go stale.
          mesh.frustumCulled = false;
          state.meshes.set(si, mesh);
          board.content.add(mesh);
        }
        const low = new THREE.Color(set.colour.low);
        const high = new THREE.Color(set.colour.high);
        list.forEach((e, i) => {
          const [x, , z] = cellCenter(e.cx, e.cy, cellCm);
          m.makeScale(1, e.height, 1).setPosition(x + (set.offset ?? 0) * size, BASE + e.height / 2, z);
          mesh.setMatrixAt(i, m);
          mesh.setColorAt(i, colour.copy(low).lerp(high, e.shade));
        });
        mesh.count = list.length;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      });
      board.invalidate();
    };

    const step = (now: number) => {
      const dt = state.last ? Math.min(100, now - state.last) : 16;
      state.last = now;
      let moving = false;
      for (const [key, e] of state.entries) {
        e.height = ease(e.height, e.target, dt, 110);
        if (e.height !== e.target) moving = true;
        else if (e.target === 0) state.entries.delete(key);
      }
      draw();
      state.frame = moving ? requestAnimationFrame(step) : 0;
      if (!moving) state.last = 0;
    };
    cancelAnimationFrame(state.frame);
    state.last = 0;
    state.frame = requestAnimationFrame(step);
  }, [board, sets, max, cellCm, span]);

  // Markers: a yellow ring on the floor and a tag above the column.
  const tagsRef = useRef<THREE.Group | null>(null);
  useEffect(() => {
    if (!board || span === null) return;
    if (tagsRef.current) {
      board.content.remove(tagsRef.current);
      disposeTree(tagsRef.current);
    }
    const group = new THREE.Group();
    for (const marker of markers) {
      const h = heightOf(marker.value, max, span);
      const tag = label(marker.text, "#18222d", "rgba(255,225,77,0.97)", 0.95);
      tag.position.set(...cellCenter(marker.cx, marker.cy, marker.cellCm, BASE + h + 3));
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry((marker.cellCm / 100) * 0.75, 0.4, 10, 48),
        new THREE.MeshBasicMaterial({ color: COLOURS.highlight }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(...cellCenter(marker.cx, marker.cy, marker.cellCm, BASE + 0.1));
      group.add(tag, ring);
    }
    board.content.add(group);
    tagsRef.current = group;
    board.invalidate();
  }, [board, markers, max, span]);

  return <SceneFrame host={host} failed={failed} label={aria} quiet={quiet} onReset={() => board?.look(home.current)} />;
}
