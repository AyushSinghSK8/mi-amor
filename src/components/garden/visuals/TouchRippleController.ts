/**
 * TouchRippleController.ts
 *
 * Lightweight, non-intrusive pointer and touch ripple emitter for Three.js scenes.
 *
 * Requirements:
 * 1. Passive event handling: NEVER calls preventDefault() or stopPropagation().
 * 2. Zero interference with camera orbit rotation, two-finger pinch-zoom, or UI elements.
 * 3. Projects screen touch/mouse coordinates accurately to the scene Z=0 world plane.
 * 4. Throttle / debounce control to avoid saturating GPU ripple uniforms.
 * 5. Full lifecycle cleanup.
 */

import * as THREE from "three";

export interface RippleSink {
  addRipple: (worldX: number, worldY: number, intensity?: number) => void;
  setPointerDisturbance?: (worldX: number, worldY: number, intensity: number, vx?: number, vy?: number) => void;
}

export interface TouchControllerOptions {
  enableRipples?: boolean;
}

export class TouchRippleController {
  private domElement: HTMLElement | null = null;
  private camera: THREE.Camera | null = null;
  private sink: RippleSink | null = null;
  private enabled = true;
  private readonly planeZ0 = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly raycaster = new THREE.Raycaster();
  private readonly mouseCoord = new THREE.Vector2();
  private readonly hitPoint = new THREE.Vector3();

  // Continuous pointer dynamics (position, velocity, intensity)
  private currentWorldPos = new THREE.Vector2(0, 0);   // Target world position from mouse/touch
  private smoothedWorldPos = new THREE.Vector2(0, 0);  // Smoothly tracked world position passed to shader
  private prevRawPos = new THREE.Vector2(0, 0);        // Previous raw position for velocity delta
  private smoothedVelocity = new THREE.Vector2(0, 0);  // Damped, smoothed velocity vector
  private currentIntensity = 0.0;                      // Current active disturbance intensity
  private targetIntensity = 0.0;                       // Desired intensity target
  private isPointerInside = false;                     // Whether pointer is currently within canvas bounds
  private lastMoveTime = 0;                            // Timestamp of last movement event

  // Bound listener references for exact removal
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;
  private onPointerLeaveBound: () => void;

  constructor(options?: TouchControllerOptions) {
    if (options?.enableRipples !== undefined) {
      this.enabled = options.enableRipples;
    }
    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    this.onPointerLeaveBound = this.handlePointerLeave.bind(this);
  }

  /**
   * Attaches the ripple controller to a canvas DOM element, scene camera, and ripple sink.
   */
  public attach(domElement: HTMLElement, camera: THREE.Camera, sink: RippleSink, options?: TouchControllerOptions): void {
    this.detach();

    this.domElement = domElement;
    this.camera = camera;
    this.sink = sink;
    if (options?.enableRipples !== undefined) {
      this.enabled = options.enableRipples;
    }

    // Passive listeners: guaranteed never to block scrolling, zooming, or orbit gestures
    if (domElement && typeof domElement.addEventListener === "function") {
      domElement.addEventListener("pointerdown", this.onPointerDownBound, { passive: true });
      domElement.addEventListener("pointermove", this.onPointerMoveBound, { passive: true });
      domElement.addEventListener("pointerup", this.onPointerUpBound, { passive: true });
      domElement.addEventListener("pointercancel", this.onPointerUpBound, { passive: true });
      domElement.addEventListener("pointerleave", this.onPointerLeaveBound, { passive: true });
      domElement.addEventListener("pointerout", this.onPointerLeaveBound, { passive: true });
    }
  }

  /**
   * Detaches listeners and releases references.
   */
  public detach(): void {
    if (this.domElement) {
      if (typeof this.domElement.removeEventListener === "function") {
        this.domElement.removeEventListener("pointerdown", this.onPointerDownBound);
        this.domElement.removeEventListener("pointermove", this.onPointerMoveBound);
        this.domElement.removeEventListener("pointerup", this.onPointerUpBound);
        this.domElement.removeEventListener("pointercancel", this.onPointerUpBound);
        this.domElement.removeEventListener("pointerleave", this.onPointerLeaveBound);
        this.domElement.removeEventListener("pointerout", this.onPointerLeaveBound);
      }
      this.domElement = null;
    }
    this.camera = null;
    this.sink = null;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getSmoothedWorldPos(): THREE.Vector2 {
    return this.smoothedWorldPos;
  }

  public getSmoothedVelocity(): THREE.Vector2 {
    return this.smoothedVelocity;
  }

  public getCurrentIntensity(): number {
    return this.currentIntensity;
  }

  /**
   * Directly triggers a ripple at known 3D world coordinates (e.g. from a hand gesture event).
   */
  public emitWorldRipple(x: number, y: number, intensity = 1.0): void {
    if (!this.enabled || !this.sink) return;
    this.currentWorldPos.set(x, y);
    this.smoothedWorldPos.set(x, y);
    this.prevRawPos.set(x, y);
    this.smoothedVelocity.set(0, 0);
    this.targetIntensity = Math.min(1.0, intensity);
    this.currentIntensity = this.targetIntensity;
    this.isPointerInside = true;
    this.lastMoveTime = performance.now();
    this.sink.setPointerDisturbance?.(x, y, this.currentIntensity, 0, 0);
    this.sink.addRipple(x, y, intensity);
  }

  private handlePointerDown(e: PointerEvent): void {
    if (!this.enabled || !this.domElement || !this.camera || !this.sink) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;

    const hit = this.unprojectPointer(e.clientX, e.clientY);
    if (hit) {
      this.isPointerInside = true;
      this.currentWorldPos.set(hit.x, hit.y);
      this.smoothedWorldPos.set(hit.x, hit.y);
      this.prevRawPos.set(hit.x, hit.y);
      this.smoothedVelocity.set(0, 0);
      this.targetIntensity = 0.7;
      this.currentIntensity = 0.7;
      this.lastMoveTime = performance.now();

      this.sink.setPointerDisturbance?.(hit.x, hit.y, this.currentIntensity, 0, 0);
      this.sink.addRipple(hit.x, hit.y, 1.0);
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.enabled || !this.domElement || !this.camera || !this.sink) return;
    const isDrag = e.buttons === 1;
    const isMouseHover = e.pointerType === "mouse";
    if (!isDrag && !isMouseHover) return;

    const hit = this.unprojectPointer(e.clientX, e.clientY);
    if (hit) {
      const now = performance.now();
      const dt = this.lastMoveTime > 0 ? Math.max(0.005, (now - this.lastMoveTime) / 1000.0) : 0.016;

      // Track cursor velocity vector
      const rawVx = (hit.x - this.prevRawPos.x) / dt;
      const rawVy = (hit.y - this.prevRawPos.y) / dt;
      this.prevRawPos.set(hit.x, hit.y);

      // Smooth direction/velocity response (gentle 0.30 EMA filter)
      this.smoothedVelocity.x = THREE.MathUtils.lerp(this.smoothedVelocity.x, rawVx, 0.30);
      this.smoothedVelocity.y = THREE.MathUtils.lerp(this.smoothedVelocity.y, rawVy, 0.30);

      // Clamp max velocity to 250 units/s to avoid any sudden displacement spikes
      const speed = this.smoothedVelocity.length();
      if (speed > 250.0) {
        this.smoothedVelocity.multiplyScalar(250.0 / speed);
      }

      this.currentWorldPos.set(hit.x, hit.y);
      this.isPointerInside = true;
      this.targetIntensity = 0.75;
      this.lastMoveTime = now;

      // Smooth world-space position towards target (avoiding instant jumps)
      const posAlpha = 1.0 - Math.exp(-dt * 9.0);
      this.smoothedWorldPos.lerp(this.currentWorldPos, posAlpha);
      this.currentIntensity = THREE.MathUtils.lerp(this.currentIntensity, this.targetIntensity, 0.35);

      // Deliver continuous disturbance
      this.sink.setPointerDisturbance?.(
        this.smoothedWorldPos.x,
        this.smoothedWorldPos.y,
        this.currentIntensity,
        this.smoothedVelocity.x,
        this.smoothedVelocity.y,
      );
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (e.pointerType !== "mouse") {
      this.isPointerInside = false;
      this.targetIntensity = 0.0;
      this.smoothedVelocity.multiplyScalar(0.4);
    }
  }

  private handlePointerLeave(): void {
    this.isPointerInside = false;
    this.targetIntensity = 0.0;
    this.smoothedVelocity.multiplyScalar(0.3);
  }

  private unprojectPointer(clientX: number, clientY: number): THREE.Vector3 | null {
    if (!this.domElement || !this.camera) return null;

    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.mouseCoord.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.mouseCoord.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.mouseCoord, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.planeZ0, this.hitPoint);

    if (hit) {
      hit.x = Math.max(-850, Math.min(850, hit.x));
      hit.y = Math.max(-850, Math.min(850, hit.y));
      return hit;
    }
    return null;
  }

  public update(dt = 0.016): void {
    if (!this.sink) return;
    if (this.currentIntensity <= 0.001 && this.targetIntensity <= 0.001) return;

    const now = performance.now();
    const timeSinceMove = this.lastMoveTime > 0 ? (now - this.lastMoveTime) / 1000.0 : 0.0;

    // Continue frame-rate-independent smoothing of position towards target
    const posAlpha = 1.0 - Math.exp(-dt * 9.0);
    this.smoothedWorldPos.lerp(this.currentWorldPos, posAlpha);

    // If pointer is idle (> 40ms without move) or left the garden, damp velocity and decay intensity
    const isIdle = timeSinceMove > 0.04 || !this.isPointerInside;
    if (isIdle) {
      this.smoothedVelocity.multiplyScalar(Math.exp(-dt * 5.0));
      this.currentIntensity = Math.max(0.0, this.currentIntensity - dt * 1.5);

      if (this.currentIntensity <= 0.001) {
        this.currentIntensity = 0.0;
        this.smoothedVelocity.set(0, 0);
      }
    } else {
      this.currentIntensity = THREE.MathUtils.lerp(
        this.currentIntensity,
        this.targetIntensity,
        1.0 - Math.exp(-dt * 8.0)
      );
    }

    this.sink.setPointerDisturbance?.(
      this.smoothedWorldPos.x,
      this.smoothedWorldPos.y,
      this.currentIntensity,
      this.smoothedVelocity.x,
      this.smoothedVelocity.y,
    );
  }

  public dispose(): void {
    this.detach();
  }
}
