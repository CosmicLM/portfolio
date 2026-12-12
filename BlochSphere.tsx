/**
 * BlochSphere.tsx — Interactive 3D Bloch Sphere
 * Three orthogonal great circles + a softly lit translucent volume,
 * closer to a textbook Bloch sphere diagram than a wireframe globe.
 * Uses Three.js for WebGL rendering with mouse-drag interaction.
 */

import { useEffect, useRef, useState } from "react";
import {
  AdditiveBlending,
  AmbientLight,
  ArrowHelper,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Line,
  LineBasicMaterial,
  LineDashedMaterial,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
  WebGLRenderer,
} from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

interface BlochSphereProps {
  theta?: number;
  phi?: number;
  interactive?: boolean;
  className?: string;
}

interface TrailBufferController {
  line: Line2;
  material: LineMaterial;
  pushPoint: (tip: Vector3) => void;
}

const LINE_COLOR = 0x7d5634;
const LINE_COLOR_STRONG = 0x5f401f;
const CREAM = 0xfff8ef;
const POLE_BOTTOM = 0xb99267;
const PAGE_BG_COLOR = 0xf7f4ee;
const TRAIL_LENGTH = 180;
const VECTOR_LENGTH = 0.95;
const TWO_PI = Math.PI * 2;

function createGlowTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) {
    return new CanvasTexture(canvas);
  }
  const half = size / 2;
  const gradient = context.createRadialGradient(half, half, 0, half, half, half);
  gradient.addColorStop(0, "rgba(255,248,239,1)");
  gradient.addColorStop(0.4, "rgba(255,248,239,0.5)");
  gradient.addColorStop(1, "rgba(255,248,239,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return new CanvasTexture(canvas);
}

function createGreatCircle(
  pointOnPlane: (angle: number) => Vector3,
  color: number,
  opacity: number,
  segments = 96
): Line {
  const points: Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    points.push(pointOnPlane((i / segments) * TWO_PI));
  }
  const geometry = new BufferGeometry().setFromPoints(points);
  const material = new LineBasicMaterial({ color, transparent: true, opacity });
  return new Line(geometry, material);
}

function buildStaticTrailColors(pointCount: number): Float32Array {
  const headColor = new Color(LINE_COLOR_STRONG);
  const tailColor = new Color(PAGE_BG_COLOR);
  const scratchColor = new Color();
  const colors = new Float32Array(pointCount * 3);

  for (let i = 0; i < pointCount; i++) {
    const age = i / pointCount;
    const fade = Math.pow(1 - age, 1.6);
    scratchColor.copy(headColor).lerp(tailColor, 1 - fade);
    colors[i * 3] = scratchColor.r;
    colors[i * 3 + 1] = scratchColor.g;
    colors[i * 3 + 2] = scratchColor.b;
  }
  return colors;
}

// Pre-allocates GPU buffers once and updates segment coordinates in-place
// each frame to prevent leaking 3 WebGLBuffers per frame via setPositions/setColors.
function createTrailController(width: number, height: number): TrailBufferController {
  const geometry = new LineGeometry();
  geometry.setPositions(new Float32Array(TRAIL_LENGTH * 3));
  geometry.setColors(buildStaticTrailColors(TRAIL_LENGTH));

  const material = new LineMaterial({
    color: 0xffffff,
    vertexColors: true,
    linewidth: 3,
    dashed: true,
    dashSize: 0.05,
    gapSize: 0.035,
    transparent: true,
    depthWrite: false,
  });
  material.resolution.set(width, height);

  const line = new Line2(geometry, material);
  line.computeLineDistances();
  line.frustumCulled = false;
  line.visible = false;
  geometry.instanceCount = 0;

  const startAttr = geometry.attributes.instanceStart as InterleavedBufferAttribute;
  const distAttr = geometry.attributes.instanceDistanceStart as InterleavedBufferAttribute;
  const posBuffer = startAttr.data as InstancedInterleavedBuffer;
  const distBuffer = distAttr.data as InstancedInterleavedBuffer;
  const segmentPositions = posBuffer.array as Float32Array;
  const segmentDistances = distBuffer.array as Float32Array;

  const ringCoords = new Float32Array(TRAIL_LENGTH * 3);
  let headIndex = 0;
  let activePoints = 0;

  const pushPoint = (tip: Vector3) => {
    headIndex = (headIndex - 1 + TRAIL_LENGTH) % TRAIL_LENGTH;
    const writeOffset = headIndex * 3;
    ringCoords[writeOffset] = tip.x;
    ringCoords[writeOffset + 1] = tip.y;
    ringCoords[writeOffset + 2] = tip.z;
    if (activePoints < TRAIL_LENGTH) activePoints++;
    if (activePoints < 2) return;

    const segmentCount = activePoints - 1;
    let cumulativeDist = 0;

    for (let i = 0; i < segmentCount; i++) {
      const currIdx = ((headIndex + i) % TRAIL_LENGTH) * 3;
      const nextIdx = ((headIndex + i + 1) % TRAIL_LENGTH) * 3;
      const x0 = ringCoords[currIdx];
      const y0 = ringCoords[currIdx + 1];
      const z0 = ringCoords[currIdx + 2];
      const x1 = ringCoords[nextIdx];
      const y1 = ringCoords[nextIdx + 1];
      const z1 = ringCoords[nextIdx + 2];

      const segOffset = i * 6;
      segmentPositions[segOffset] = x0;
      segmentPositions[segOffset + 1] = y0;
      segmentPositions[segOffset + 2] = z0;
      segmentPositions[segOffset + 3] = x1;
      segmentPositions[segOffset + 4] = y1;
      segmentPositions[segOffset + 5] = z1;

      const dx = x1 - x0;
      const dy = y1 - y0;
      const dz = z1 - z0;
      const distOffset = i * 2;
      segmentDistances[distOffset] = cumulativeDist;
      cumulativeDist += Math.hypot(dx, dy, dz);
      segmentDistances[distOffset + 1] = cumulativeDist;
    }

    posBuffer.needsUpdate = true;
    distBuffer.needsUpdate = true;
    geometry.instanceCount = segmentCount;
    line.visible = true;
  };

  return { line, material, pushPoint };
}

function populateSphereGeometry(sphereGroup: Group): void {
  const volumeMat = new MeshStandardMaterial({
    color: CREAM,
    transparent: true,
    opacity: 0.07,
    roughness: 0.65,
    metalness: 0,
    depthWrite: false,
  });
  sphereGroup.add(new Mesh(new SphereGeometry(1, 48, 32), volumeMat));

  const wireMat = new MeshBasicMaterial({
    color: LINE_COLOR,
    wireframe: true,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
  });
  sphereGroup.add(new Mesh(new SphereGeometry(1, 16, 16), wireMat));

  const equator = createGreatCircle((a) => new Vector3(Math.cos(a), 0, Math.sin(a)), LINE_COLOR, 0.38);
  const meridianXY = createGreatCircle((a) => new Vector3(Math.cos(a), Math.sin(a), 0), LINE_COLOR, 0.16);
  const meridianYZ = createGreatCircle((a) => new Vector3(0, Math.cos(a), Math.sin(a)), LINE_COLOR, 0.16);
  sphereGroup.add(equator, meridianXY, meridianYZ);

  const axisLen = 1.35;
  const axisGeo = new BufferGeometry().setFromPoints([
    new Vector3(0, -axisLen, 0),
    new Vector3(0, axisLen, 0),
  ]);
  const axisMat = new LineBasicMaterial({ color: LINE_COLOR_STRONG, transparent: true, opacity: 0.3 });
  sphereGroup.add(new Line(axisGeo, axisMat));

  const dotGeo = new SphereGeometry(0.05, 16, 16);
  const dotTop = new Mesh(
    dotGeo,
    new MeshStandardMaterial({ color: LINE_COLOR_STRONG, emissive: LINE_COLOR_STRONG, emissiveIntensity: 0.25 })
  );
  dotTop.position.set(0, 1, 0);
  const dotBottom = new Mesh(
    dotGeo,
    new MeshStandardMaterial({ color: POLE_BOTTOM, emissive: POLE_BOTTOM, emissiveIntensity: 0.25 })
  );
  dotBottom.position.set(0, -1, 0);
  sphereGroup.add(dotTop, dotBottom);
}

function disposeSceneResources(scene: Scene): void {
  scene.traverse((object: Object3D) => {
    const meshOrLine = object as Mesh;
    if (meshOrLine.geometry) {
      meshOrLine.geometry.dispose();
    }
    if (meshOrLine.material) {
      if (Array.isArray(meshOrLine.material)) {
        meshOrLine.material.forEach((mat: Material) => mat.dispose());
      } else {
        meshOrLine.material.dispose();
      }
    }
  });
}

function formatQuantumAmplitudes(theta: number): string {
  const probZero = Math.cos(theta / 2) ** 2;
  const probOne = Math.sin(theta / 2) ** 2;
  return `|ψ⟩ = ${probZero.toFixed(3)}|0⟩ + ${probOne.toFixed(3)}|1⟩`;
}

function formatQuantumAngles(theta: number, phi: number): string {
  const wrappedPhi = ((phi % TWO_PI) + TWO_PI) % TWO_PI;
  return `θ = ${theta.toFixed(3)} rad   φ = ${wrappedPhi.toFixed(3)} rad`;
}

export default function BlochSphere({
  theta: initialTheta = Math.PI / 4,
  phi: initialPhi = Math.PI / 6,
  interactive = true,
  className = "",
}: BlochSphereProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const amplitudesRef = useRef<HTMLDivElement>(null);
  const anglesRef = useRef<HTMLDivElement>(null);
  const [webglError, setWebglError] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch {
      setWebglError(true);
      return;
    }

    const initialRect = container.getBoundingClientRect();
    const initialWidth = initialRect.width || 480;
    const initialHeight = initialRect.height || 480;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.setSize(initialWidth, initialHeight, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    container.appendChild(renderer.domElement);

    const scene = new Scene();
    const camera = new PerspectiveCamera(45, initialWidth / initialHeight, 0.1, 100);
    camera.position.set(2.8, 1.8, 2.8);
    camera.lookAt(0, 0, 0);

    scene.add(new AmbientLight(0xffffff, 0.6));
    const keyLight = new DirectionalLight(0xfff3e6, 0.9);
    keyLight.position.set(3, 4, 2);
    scene.add(keyLight);

    const glowTexture = createGlowTexture();
    const auraMaterial = new SpriteMaterial({
      map: glowTexture,
      color: LINE_COLOR,
      transparent: true,
      opacity: 0.22,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const aura = new Sprite(auraMaterial);
    aura.scale.set(3.2, 3.2, 1);
    aura.position.set(0, 0, -0.6);
    scene.add(aura);

    const sphereGroup = new Group();
    scene.add(sphereGroup);
    populateSphereGeometry(sphereGroup);

    const directionScratch = new Vector3();
    const tipScratch = new Vector3();
    const stateVector = new ArrowHelper(
      new Vector3(0, 1, 0),
      new Vector3(0, 0, 0),
      VECTOR_LENGTH,
      LINE_COLOR_STRONG,
      0.18,
      0.09
    );
    sphereGroup.add(stateVector);

    const glowSprite = new Sprite(
      new SpriteMaterial({
        map: glowTexture,
        color: CREAM,
        transparent: true,
        opacity: 0.9,
        blending: AdditiveBlending,
        depthWrite: false,
      })
    );
    glowSprite.scale.set(0.34, 0.34, 1);
    sphereGroup.add(glowSprite);

    const projectionGeo = new BufferGeometry().setFromPoints([new Vector3(), new Vector3()]);
    const projectionLine = new Line(
      projectionGeo,
      new LineDashedMaterial({ color: LINE_COLOR, transparent: true, opacity: 0.45, dashSize: 0.045, gapSize: 0.035 })
    );
    projectionLine.frustumCulled = false;
    sphereGroup.add(projectionLine);

    const trail = createTrailController(initialWidth, initialHeight);
    sphereGroup.add(trail.line);

    let theta = initialTheta;
    let phi = initialPhi;
    let isDragging = false;
    let coasting = false;
    let velX = 0;
    let velY = 0;
    let prevPointerX = 0;
    let prevPointerY = 0;
    let autoRotate = true;

    const updateStateVector = (polarAngle: number, azimuthalAngle: number) => {
      const sinTheta = Math.sin(polarAngle);
      directionScratch.set(
        sinTheta * Math.cos(azimuthalAngle),
        Math.cos(polarAngle),
        sinTheta * Math.sin(azimuthalAngle)
      );
      stateVector.setDirection(directionScratch);

      tipScratch.copy(directionScratch).multiplyScalar(VECTOR_LENGTH);
      glowSprite.position.copy(tipScratch);

      const positions = projectionGeo.attributes.position as BufferAttribute;
      positions.setXYZ(0, tipScratch.x, tipScratch.y, tipScratch.z);
      positions.setXYZ(1, tipScratch.x, 0, tipScratch.z);
      positions.needsUpdate = true;
      projectionLine.computeLineDistances();

      trail.pushPoint(tipScratch);
    };

    const syncReadoutDom = (polarAngle: number, azimuthalAngle: number) => {
      if (amplitudesRef.current) {
        amplitudesRef.current.textContent = formatQuantumAmplitudes(polarAngle);
      }
      if (anglesRef.current) {
        anglesRef.current.textContent = formatQuantumAngles(polarAngle, azimuthalAngle);
      }
    };

    updateStateVector(theta, phi);
    syncReadoutDom(theta, phi);

    const beginDrag = (clientX: number, clientY: number) => {
      isDragging = true;
      coasting = false;
      autoRotate = false;
      prevPointerX = clientX;
      prevPointerY = clientY;
      container.style.cursor = "grabbing";
    };

    const moveDrag = (clientX: number, clientY: number) => {
      const dx = clientX - prevPointerX;
      const dy = clientY - prevPointerY;
      velY = dx * 0.008;
      velX = dy * 0.008;
      sphereGroup.rotation.y += velY;
      sphereGroup.rotation.x += velX;
      prevPointerX = clientX;
      prevPointerY = clientY;
    };

    const endDrag = () => {
      if (!isDragging) return;
      isDragging = false;
      coasting = true;
      container.style.cursor = "grab";
    };

    const onMouseDown = (e: MouseEvent) => beginDrag(e.clientX, e.clientY);
    const onMouseMove = (e: MouseEvent) => {
      if (isDragging) moveDrag(e.clientX, e.clientY);
    };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 0) return;
      // Without this, the browser treats the same touch as a page scroll,
      // fighting the drag-rotate and making it feel like it "glitches".
      // `touch-action: none` on the canvas (set below) backs this up at the
      // compositor level.
      e.preventDefault();
      beginDrag(e.touches[0].clientX, e.touches[0].clientY);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!isDragging || e.touches.length === 0) return;
      e.preventDefault();
      moveDrag(e.touches[0].clientX, e.touches[0].clientY);
    };

    if (interactive) {
      renderer.domElement.style.touchAction = "none";
      renderer.domElement.addEventListener("mousedown", onMouseDown);
      window.addEventListener("mousemove", onMouseMove, { passive: true });
      window.addEventListener("mouseup", endDrag, { passive: true });
      window.addEventListener("blur", endDrag);
      renderer.domElement.addEventListener("touchstart", onTouchStart, { passive: false });
      window.addEventListener("touchmove", onTouchMove, { passive: false });
      window.addEventListener("touchend", endDrag, { passive: true });
      window.addEventListener("touchcancel", endDrag, { passive: true });
    }

    const resizeObserver = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      if (width === 0 || height === 0) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      trail.material.resolution.set(width, height);
    });
    resizeObserver.observe(container);

    let frame = 0;
    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      frame++;

      if (!isDragging) {
        phi += 0.014;
        theta = Math.PI / 2 + Math.sin(frame * 0.012) * 1.15;
        updateStateVector(theta, phi);

        if (frame % 4 === 0) {
          syncReadoutDom(theta, phi);
        }

        if (coasting) {
          sphereGroup.rotation.y += velY;
          sphereGroup.rotation.x += velX;
          velX *= 0.94;
          velY *= 0.94;
          if (Math.abs(velX) + Math.abs(velY) < 0.0002) {
            coasting = false;
            velX = 0;
            velY = 0;
            autoRotate = true;
          }
        } else if (autoRotate) {
          sphereGroup.rotation.y += 0.0025;
        }
      }

      auraMaterial.opacity = 0.18 + Math.sin(frame * 0.01) * 0.04;
      renderer.render(scene, camera);
    };

    const visibilityObserver = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          if (!rafId) animate();
        } else if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      },
      { threshold: 0 }
    );
    visibilityObserver.observe(container);

    return () => {
      visibilityObserver.disconnect();
      resizeObserver.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
      if (interactive) {
        renderer.domElement.removeEventListener("mousedown", onMouseDown);
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", endDrag);
        window.removeEventListener("blur", endDrag);
        renderer.domElement.removeEventListener("touchstart", onTouchStart);
        window.removeEventListener("touchmove", onTouchMove);
        window.removeEventListener("touchend", endDrag);
        window.removeEventListener("touchcancel", endDrag);
      }
      stateVector.dispose();
      disposeSceneResources(scene);
      glowTexture.dispose();
      renderer.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [initialTheta, initialPhi, interactive]);

  if (webglError) {
    return (
      <div className="bloch-frame" aria-hidden="true">
        <div className="bloch-sphere" />
        <div className="bloch-orbit bloch-orbit-large" />
        <div className="bloch-orbit bloch-orbit-small" />
        <div className="bloch-axis bloch-axis-horizontal" />
        <div className="bloch-axis bloch-axis-vertical" />
        <div className="bloch-axis bloch-axis-depth" />
        <div className="bloch-equator" />
        <div className="bloch-meridian" />
        <div className="bloch-state" />
        <div className="bloch-pole bloch-pole-top" />
        <div className="bloch-pole bloch-pole-bottom" />
        <div className="bloch-label bloch-label-top">|0⟩</div>
        <div className="bloch-label bloch-label-bottom">|1⟩</div>
      </div>
    );
  }

  return (
    <div className={`bloch-container ${className}`.trim()}>
      <div
        ref={mountRef}
        className="bloch-canvas-mount"
        style={{ cursor: interactive ? "grab" : "default" }}
      />

      <div className="bloch-readout">
        <div className="bloch-readout-muted">// quantum state</div>
        <div ref={amplitudesRef} className="bloch-readout-strong">
          {formatQuantumAmplitudes(initialTheta)}
        </div>
        <div ref={anglesRef} className="bloch-readout-muted">
          {formatQuantumAngles(initialTheta, initialPhi)}
        </div>
      </div>

      <div className="bloch-pole-label bloch-pole-label-top">|0⟩</div>
      <div className="bloch-pole-label bloch-pole-label-bottom">|1⟩</div>

      {interactive && <div className="bloch-drag-hint">drag to rotate</div>}
    </div>
  );
}
