import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import type { Geometry } from "../lib/types";
import { ATTACK, cellCenter, DEFEND, mapCells, orbitPosition, shelter } from "./model";

export const COLOURS = {
  board: 0x123250,
  gridMajor: 0x2b4c6c,
  gridMinor: 0x1d4061,
  floor: 0xf1f4f7,
  floorAttack: 0xf6c9c4,
  floorDefend: 0xbfe3e2,
  wall: 0xa9b8c7,
  wallBase: 0x6f8296,
  attack: 0xd2382e,
  defend: 0x0f8b8d,
  ink: 0x18222d,
  highlight: 0xffe14d,
  smoke: 0xdfe6ee,
};

export const SIDE_CSS = { attacker: "rgba(210,56,46,0.95)", defender: "rgba(15,139,141,0.95)" } as const;

export interface View {
  az: number;
  el: number;
  dist: number;
  /** Raise the point the camera looks at, for tall scenes. */
  lift?: number;
  fov?: number;
}

export interface MapModel {
  center: THREE.Vector3;
  span: number;
  group: THREE.Group;
  /** Floor tiles, one instance per cell, in the order of `cells`. */
  floor: THREE.InstancedMesh;
  cells: [number, number][];
  cellCm: number;
  /** How sheltered each floor tile is, from 0 (open) to 1 (walled in). */
  shade: Float32Array;
  /** Wall cells as "cx,cy", and how tall the walls stand. */
  walls: Set<string>;
  wallHeight: number;
}

/** Free every geometry, material and texture under an object. */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (mesh as { material?: THREE.Material | THREE.Material[] }).material;
    for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      const map = (m as THREE.SpriteMaterial).map;
      if (map) map.dispose();
      m.dispose();
    }
  });
}

export function clearGroup(group: THREE.Group): void {
  for (const child of [...group.children]) {
    group.remove(child);
    disposeTree(child);
  }
}

/**
 * One WebGL scene drawn into a container: the board, lights, an orbiting camera and
 * a content group that each view fills. It draws only when something changed.
 */
export class Board {
  readonly scene = new THREE.Scene();
  readonly content = new THREE.Group();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly renderer: THREE.WebGLRenderer;
  private readonly host: HTMLElement;
  private readonly resize: ResizeObserver;
  private readonly onScroll = () => this.invalidate();
  /** Runs just before each drawing, after the camera has moved; views use it for things that depend on the camera. */
  beforeRender: (() => void) | null = null;
  private readonly seen: IntersectionObserver | null;
  private onScreen = true;
  private readonly lines = new Set<LineMaterial>();
  private map: MapModel | null = null;
  private sun: THREE.DirectionalLight | null = null;
  private frame = 0;
  private spinning = false;
  private last = 0;
  private slow = 0;
  private lowered = false;
  private disposed = false;

  constructor(host: HTMLElement) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.className = "board3d-canvas";
    host.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color(COLOURS.board);
    this.scene.add(new THREE.HemisphereLight(0xdfe9f5, 0x0b2238, 1.1));
    this.scene.add(this.content);

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.5, 3000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.screenSpacePanning = false;
    this.controls.addEventListener("change", () => this.invalidate());
    // Turning on its own stops as soon as someone takes the camera.
    this.controls.addEventListener("start", () => {
      if (this.spinning) this.setSpin(false);
    });

    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    // Draw a fresh picture while the page scrolls, so the view never shows a torn, half-moved frame.
    window.addEventListener("scroll", this.onScroll, { capture: true, passive: true });
    // Off screen, a spinning board stops drawing until it scrolls back into view.
    this.seen =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            this.onScreen = entries.some((e) => e.isIntersecting);
            if (this.onScreen) this.invalidate();
          });
    this.seen?.observe(host);
    this.fit();
  }

  /** Size the drawing to the container; line widths are in pixels so they need the new size too. */
  private fit(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    for (const m of this.lines) m.resolution.set(w, h);
    this.invalidate();
  }

  /** Ask for one more drawing; several requests in the same frame draw once. */
  invalidate(): void {
    if (this.disposed || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      // Damping keeps the camera moving for a moment after a drag ends, and update() reports that.
      const moving = this.controls.update();
      this.beforeRender?.();
      this.renderer.render(this.scene, this.camera);
      this.watchSpeed();
      if (moving || (this.spinning && this.onScreen)) this.invalidate();
    });
  }

  /**
   * While frames follow each other closely (playback, dragging), count the slow ones. If most
   * are slower than about 25 frames a second, drop shadows and draw at one pixel per pixel.
   */
  private watchSpeed(): void {
    const now = performance.now();
    const gap = now - this.last;
    this.last = now;
    if (this.lowered || gap > 200) return;
    this.slow = Math.max(0, this.slow + (gap > 40 ? 1 : -1));
    if (this.slow > 30) {
      this.lowered = true;
      this.renderer.shadowMap.enabled = false;
      this.renderer.setPixelRatio(1);
      this.scene.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (mat) mat.needsUpdate = true;
      });
      this.fit();
    }
  }

  /** Turn the board slowly on its own; used where nobody is driving the view. */
  setSpin(on: boolean): void {
    this.spinning = on;
    this.controls.autoRotate = on;
    this.controls.autoRotateSpeed = 0.6;
    this.invalidate();
  }

  /** The map as a model: a floor tile wherever players stood, walls on every empty tile next to one. */
  setMap(geometry: Geometry, wallHeight = 3): MapModel | null {
    if (this.map) {
      this.scene.remove(this.map.group);
      disposeTree(this.map.group);
      this.map = null;
    }
    const cells = mapCells(geometry);
    if (!cells) return null;
    const group = new THREE.Group();
    const m = new THREE.Matrix4();
    const cellCm = geometry.footprint_cell_cm;

    const floor = new THREE.InstancedMesh(
      new THREE.BoxGeometry(cells.size, 0.35, cells.size),
      new THREE.MeshStandardMaterial({ color: COLOURS.floor, roughness: 0.9 }),
      cells.floor.length,
    );
    cells.floor.forEach(([cx, cy], i) => {
      const [x, y, z] = cellCenter(cx, cy, cellCm, 0.175);
      floor.setMatrixAt(i, m.makeTranslation(x, y, z));
    });
    floor.receiveShadow = true;
    group.add(floor);
    const shade = shelter(cells.floor, cells.walls);

    // Walls shade from a darker foot to a lighter top, which reads as depth without extra lights.
    const wallGeometry = new THREE.BoxGeometry(cells.size, wallHeight, cells.size);
    const base = new THREE.Color(COLOURS.wallBase);
    const top = new THREE.Color(COLOURS.wall);
    const pos = wallGeometry.getAttribute("position");
    const tint = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      c.copy(base).lerp(top, pos.getY(i) / wallHeight + 0.5);
      c.toArray(tint, i * 3);
    }
    wallGeometry.setAttribute("color", new THREE.BufferAttribute(tint, 3));
    const walls = new THREE.InstancedMesh(
      wallGeometry,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }),
      cells.walls.length,
    );
    cells.walls.forEach(([cx, cy], i) => {
      const [x, y, z] = cellCenter(cx, cy, cellCm, wallHeight / 2);
      walls.setMatrixAt(i, m.makeTranslation(x, y, z));
    });
    walls.castShadow = true;
    walls.receiveShadow = true;
    group.add(walls);

    const center = new THREE.Vector3(...cells.center);
    const span = cells.span;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(span * 6, span * 6), new THREE.MeshStandardMaterial({ color: COLOURS.board, roughness: 1 }));
    board.rotation.x = -Math.PI / 2;
    board.position.set(center.x, -0.01, center.z);
    board.receiveShadow = true;
    group.add(board);
    // Same 4.4 m squares as the board pattern behind the 2D pages.
    const grid = new THREE.GridHelper(span * 6, Math.round((span * 6) / 4.4), COLOURS.gridMajor, COLOURS.gridMinor);
    grid.position.set(center.x, 0.005, center.z);
    group.add(grid);

    this.scene.add(group);
    this.map = { center, span, group, floor, cells: cells.floor, cellCm, shade, walls: new Set(cells.walls.map(([cx, cy]) => `${cx},${cy}`)), wallHeight };
    this.tintFloor(null);
    this.placeSun(center, span);
    this.scene.fog = new THREE.Fog(COLOURS.board, span * 2.4, span * 5.5);
    this.controls.minDistance = span * 0.25;
    this.controls.maxDistance = span * 3.2;
    this.invalidate();
    return this.map;
  }

  private placeSun(center: THREE.Vector3, span: number): void {
    if (this.sun) {
      this.scene.remove(this.sun, this.sun.target);
      this.sun.dispose();
    }
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(center.x - span * 0.6, span * 1.1, center.z + span * 0.5);
    sun.target.position.copy(center);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const s = span * 0.75;
    Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: span * 4 });
    sun.shadow.bias = -0.0004;
    this.scene.add(sun, sun.target);
    this.sun = sun;
  }

  /**
   * Colour each floor tile by side (codes from nearestSide), or plain when sides is null.
   * Tiles next to walls are drawn slightly darker either way.
   */
  tintFloor(sides: Uint8Array | null): void {
    const map = this.map;
    if (!map) return;
    const plain = new THREE.Color(COLOURS.floor);
    const attack = new THREE.Color(COLOURS.floorAttack);
    const defend = new THREE.Color(COLOURS.floorDefend);
    const c = new THREE.Color();
    for (let i = 0; i < map.cells.length; i++) {
      const side = sides ? sides[i] : 0;
      c.copy(side === ATTACK ? attack : side === DEFEND ? defend : plain).multiplyScalar(1 - (map.shade[i] ?? 0) * 0.3);
      map.floor.setColorAt(i, c);
    }
    if (map.floor.instanceColor) map.floor.instanceColor.needsUpdate = true;
    this.invalidate();
  }

  /** Whether a wall stands between the camera and a point, checked every half metre along the line. */
  wallBefore(point: THREE.Vector3): boolean {
    const map = this.map;
    if (!map) return false;
    const from = this.camera.position;
    const length = from.distanceTo(point);
    const steps = Math.ceil(length / 0.5);
    const p = new THREE.Vector3();
    // The last metre is left out so the wall a player stands beside does not count.
    for (let i = 1; i < steps - 2; i++) {
      p.lerpVectors(from, point, i / steps);
      if (p.y > map.wallHeight || p.y < 0) continue;
      const size = map.cellCm / 100;
      if (map.walls.has(`${Math.floor(p.x / size)},${Math.floor(-p.z / size)}`)) return true;
    }
    return false;
  }

  /** Move the point the camera circles to `target`, keeping the camera's angle and distance. */
  followTo(target: THREE.Vector3): void {
    const shift = target.clone().sub(this.controls.target);
    this.controls.target.copy(target);
    this.camera.position.add(shift);
    this.invalidate();
  }

  /** The first of `objects` under a point on the canvas, if any. */
  pick(clientX: number, clientY: number, objects: THREE.Object3D[]): THREE.Object3D | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = ray.intersectObjects(objects, false).find((h) => h.object.visible);
    return hit ? hit.object : null;
  }

  /** Put the camera at a set angle around the map. */
  look(view: View): void {
    if (!this.map) return;
    const { center, span } = this.map;
    const lift = view.lift ?? 0;
    const [x, y, z] = orbitPosition([center.x, 0, center.z], span, view.az, view.el, view.dist);
    this.camera.fov = view.fov ?? 32;
    this.camera.position.set(x, y + lift, z);
    this.controls.target.set(center.x, lift * 0.55, center.z);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.invalidate();
  }

  /** A line of constant pixel width through world points. */
  line(points: THREE.Vector3[], color: number, width: number, opacity = 1): Line2 {
    const geometry = new LineGeometry();
    geometry.setPositions(points.flatMap((p) => [p.x, p.y, p.z]));
    const material = new LineMaterial({ color, linewidth: width, transparent: opacity < 1, opacity, worldUnits: false });
    material.resolution.set(Math.max(1, this.host.clientWidth), Math.max(1, this.host.clientHeight));
    this.lines.add(material);
    material.addEventListener("dispose", () => this.lines.delete(material));
    const line = new Line2(geometry, material);
    line.computeLineDistances();
    return line;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.seen?.disconnect();
    window.removeEventListener("scroll", this.onScroll, { capture: true });
    this.beforeRender = null;
    this.controls.dispose();
    disposeTree(this.scene);
    this.sun?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function drawTag(canvas: HTMLCanvasElement, text: string, color: string, background: string): number {
  const ctx = canvas.getContext("2d");
  if (!ctx) return 120;
  const font = "600 30px 'IBM Plex Sans', Arial, sans-serif";
  ctx.font = font;
  const width = Math.ceil(ctx.measureText(text).width) + 28;
  canvas.width = width;
  canvas.height = 46;
  ctx.font = font;
  ctx.fillStyle = background;
  ctx.beginPath();
  ctx.roundRect(0, 0, width, 46, 10);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, 14, 24);
  return width;
}

/** Tag height as a part of the distance to the camera; about 30 px on a 600 px tall view. */
const TAG_HEIGHT = 0.03;

/** A text tag that always faces the camera and draws over the model. */
export function label(text: string, color: string, background: string, scale = 1): THREE.Sprite {
  const canvas = document.createElement("canvas");
  const width = drawTag(canvas, text, color, background);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Fixed size on screen, so names stay readable however far the camera is.
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, sizeAttenuation: false }));
  sprite.scale.set((width / 46) * TAG_HEIGHT * scale, TAG_HEIGHT * scale, 1);
  sprite.renderOrder = 10;
  return sprite;
}

/** The X that marks where a player died. */
export function deathMark(size = 2.4): THREE.Group {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color: COLOURS.ink });
  for (const angle of [Math.PI / 4, -Math.PI / 4]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(size, 0.35, size * 0.19), material);
    bar.rotation.y = angle;
    group.add(bar);
  }
  return group;
}
