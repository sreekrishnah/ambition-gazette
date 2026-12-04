"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  GazzyAnimationController,
  type GazzyAnimState,
} from "./gazzyAnimationController";

export type { GazzyAnimState };

export interface GazzyMascotProps {
  state:
    | GazzyAnimState
    | "idle"
    | "listening"
    | "speaking"
    | "thinking"
    | "processing"
    | "look-around"
    | "look_around"
    | "opening"
    | "closing"
    | "thankful"
    | "thanks"
    | "interrupted"
    | "error"
    | "stopped"
    | "language_selection"
    | "connecting";
  audioLevel?: number;
  className?: string;
  interactive?: boolean;
  onClick?: () => void;
  onLoaded?: () => void;
}

/**
 * Maps voice session and UI states to Gazzy animation states.
 */
function mapVoiceStateToGazzyState(rawState: string): GazzyAnimState {
  switch (rawState) {
    case "listening":
    case "LISTENING":
      return "LISTENING";
    case "processing":
    case "thinking":
    case "THINKING":
      return "THINKING";
    case "speaking":
    case "SPEAKING":
    case "SPEAKING_A":
      return "SPEAKING_A";
    case "SPEAKING_B":
      return "SPEAKING_B";
    case "look-around":
    case "look_around":
    case "LOOK_AROUND":
      return "LOOK_AROUND";
    case "closing":
    case "thankful":
    case "thanks":
    case "CLOSING":
      return "CLOSING";
    case "opening":
    case "language_selection":
    case "connecting":
    case "idle":
    case "IDLE":
    case "stopped":
    case "error":
    default:
      return "IDLE";
  }
}

// Module-level asset cache so re-renders/navigation never re-fetch or show T-pose
let cachedBaseGltf: GLTF | null = null;
let cachedClips: Record<string, THREE.AnimationClip> | null = null;
let activeLoadPromise: Promise<{ baseGltf: GLTF; clips: Record<string, THREE.AnimationClip> }> | null = null;

/**
 * Creates high-fidelity elliptical contact shadow texture with soft ambient occlusion falloff.
 */
function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 512, 512);
    const gradient = ctx.createRadialGradient(256, 256, 12, 256, 256, 240);
    gradient.addColorStop(0, "rgba(22, 10, 6, 0.75)");     // Dense contact core under soles
    gradient.addColorStop(0.22, "rgba(35, 18, 12, 0.52)");  // Foot contact rim
    gradient.addColorStop(0.50, "rgba(50, 25, 15, 0.22)");  // Soft diffused ambient penumbra
    gradient.addColorStop(0.80, "rgba(60, 30, 20, 0.06)");  // Outer feathering
    gradient.addColorStop(1, "rgba(0, 0, 0, 0)");           // 100% transparent edge
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 512, 512);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/**
 * GazzyMascot:
 * Interactive 3D mascot component rendering Gazzy with full-body framing,
 * real-time directional + contact shadow effects, and 360-degree horizontal scrolling/rotation.
 *
 * Supports:
 *  - 360° horizontal scrolling via mouse drag, touch drag, and trackpad/wheel scroll
 *  - Smooth inertial momentum and physics-based damping
 *  - Soft directional Three.js shadow maps and ambient contact ground shadow
 *  - Real-time skeletal animation blending across updated animations:
 *      • Normal Idle (natural 8.3s idle loop)
 *      • Look Around (inquisitive observation / thinking gesture)
 *      • Talking 1 (conversational speaking style A)
 *      • Talking 2 (expressive speaking style B)
 *  - Preserves exact 60% rendered height with seamless zero-clipping alpha canvas
 */
export function GazzyMascot({
  state,
  audioLevel = 0,
  className = "",
  interactive = true,
  onClick,
  onLoaded,
}: GazzyMascotProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hasWebGL, setHasWebGL] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const controllerRef = useRef<GazzyAnimationController | null>(null);
  const audioLevelRef = useRef<number>(audioLevel);

  const interactiveRef = useRef<boolean>(interactive);

  const onClickRef = useRef(onClick);

  const onLoadedRef = useRef(onLoaded);
  // Keep the latest values readable from callbacks and the render loop without writing refs during render.
  useEffect(() => {
    audioLevelRef.current = audioLevel;
    interactiveRef.current = interactive;
    onClickRef.current = onClick;
    onLoadedRef.current = onLoaded;
  });

  // Ref to prevent click trigger when user dragged to rotate 360 degrees
  const suppressClickRef = useRef<boolean>(false);

  const targetState = mapVoiceStateToGazzyState(state);

  // React to prop state changes
  useEffect(() => {
    if (!controllerRef.current) return;

    const currentCtrlState = controllerRef.current.getState();

    // If currently performing initial page load wave, don't interrupt unless user starts speaking/interacts
    if (currentCtrlState === "WAVING") {
      if (state === "interrupted") {
        controllerRef.current.interrupt();
      } else if (state === "speaking") {
        controllerRef.current.setAssistantSpeaking(true);
      }
      return;
    }

    if (state === "interrupted") {
      controllerRef.current.interrupt();
    } else if (state === "speaking") {
      controllerRef.current.setAssistantSpeaking(true);
    } else {
      // Any state other than speaking ends the talking loop (after a short grace in the controller, so gaps between
      // audio chunks do not restart it). While it is still talking, the controller returns to idle by itself.
      const controller = controllerRef.current;
      controller.setAssistantSpeaking(false);
      if (!controller.isTalkingState() && targetState !== controller.getState()) controller.setState(targetState);
    }
  }, [state, targetState]);

  // User interaction listener
  const handleUserInteraction = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.notifyUserInteraction();
    }
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Attach global interaction listeners
    window.addEventListener("keydown", handleUserInteraction, { passive: true });
    window.addEventListener("touchstart", handleUserInteraction, { passive: true });
    container.addEventListener("pointerdown", handleUserInteraction, { passive: true });

    // 1. WebGL Support Check
    try {
      const testCanvas = document.createElement("canvas");
      const gl = testCanvas.getContext("webgl2") || testCanvas.getContext("webgl");
      if (!gl) {
        setHasWebGL(false);
        setIsLoading(false);
        return;
      }
    } catch {
      setHasWebGL(false);
      setIsLoading(false);
      return;
    }

    let isDestroyed = false;
    let animFrameId: number;

    // 2. Three.js Scene Setup (Dimensions: 230x260 base / 260x290 sm - ample room for unconstrained gestures)
    const scene = new THREE.Scene();
    const width = container.clientWidth || 240;
    const height = container.clientHeight || 280;

    // Camera framing keeping mascot standing directly above the "Talk with Gazzy" pill
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 50);
    camera.position.set(0, 0.76, 2.55);
    camera.lookAt(0, 0.72, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0); // 100% transparent clear color to prevent rectangular box artifact
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Enable soft real-time directional shadow maps
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    renderer.domElement.style.display = "block";
    renderer.domElement.style.position = "absolute";
    renderer.domElement.style.top = "0";
    renderer.domElement.style.left = "0";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.pointerEvents = "auto";
    renderer.domElement.style.opacity = "0";
    renderer.domElement.style.transition = "opacity 0.28s ease-in-out";

    container.appendChild(renderer.domElement);

    // 3. Studio Lighting & Shadows (Warm, crisp, and natural)
    const ambientLight = new THREE.AmbientLight(0xfffbf2, 1.35);
    scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0xfffaec, 2.2);
    keyLight.position.set(2.4, 3.8, 3.0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 10;
    keyLight.shadow.camera.left = -0.9;
    keyLight.shadow.camera.right = 0.9;
    keyLight.shadow.camera.top = 2.2;
    keyLight.shadow.camera.bottom = -0.2;
    keyLight.shadow.bias = -0.0006;
    keyLight.shadow.normalBias = 0.02;
    keyLight.shadow.radius = 2.5;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xf1f5f9, 1.1);
    fillLight.position.set(-2.6, 1.8, 2.0);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xcfd8dc, 1.3);
    rimLight.position.set(0, 3.2, -2.5);
    scene.add(rimLight);

    // 4. Ground Shadow Receivers
    // A. Real-time Directional Shadow Receiver Plane
    const shadowReceiverGeo = new THREE.PlaneGeometry(3.5, 3.5);
    const shadowReceiverMat = new THREE.ShadowMaterial({
      opacity: 0.35,
    });
    const shadowReceiverMesh = new THREE.Mesh(shadowReceiverGeo, shadowReceiverMat);
    shadowReceiverMesh.rotation.x = -Math.PI / 2;
    shadowReceiverMesh.position.set(0, 0.002, 0);
    shadowReceiverMesh.receiveShadow = true;
    scene.add(shadowReceiverMesh);

    // B. Soft Ground Contact Ambient Occlusion Shadow Plane (Elliptical under feet, scaled to 65%)
    const contactShadowGeo = new THREE.PlaneGeometry(1.05 * 0.65, 0.70 * 0.65);
    const contactShadowTex = createContactShadowTexture();
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.88,
    });
    const contactShadowMesh = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    contactShadowMesh.rotation.x = -Math.PI / 2;
    contactShadowMesh.position.set(0, 0.005, 0);

    // 5. Mascot 360-Degree Rotation Group
    // Both the character model and her contact shadow are placed inside this group,
    // allowing 360-degree horizontal scrolling and inspection while directional shadows cast accurately.
    const mascotGroup = new THREE.Group();
    mascotGroup.position.set(0, 0, 0);
    scene.add(mascotGroup);
    mascotGroup.add(contactShadowMesh);

    // 360-degree rotation physics variables
    let targetRotationY = 0;
    let currentRotationY = 0;
    let angularVelocity = 0;
    let isDragging = false;
    let lastPointerX = 0;
    let totalDragDistance = 0;

    // Expose testing handles for automated inspection
    if (typeof window !== "undefined") {
      (window as unknown as {
        __GAZZY_ROTATION?: {
          getY: () => number;
          setY: (rad: number) => void;
          rotateBy: (rad: number) => void;
        };
      }).__GAZZY_ROTATION = {
        getY: () => currentRotationY,
        setY: (rad: number) => {
          targetRotationY = rad;
          currentRotationY = rad;
          mascotGroup.rotation.y = rad;
        },
        rotateBy: (rad: number) => {
          targetRotationY += rad;
        },
      };
    }

    // 6. Load and setup assets (using module cache to guarantee instant re-mount and 0% T-pose)
    async function getOrFetchAssets() {
      if (cachedBaseGltf && cachedClips) {
        return { baseGltf: cachedBaseGltf, clips: cachedClips };
      }
      if (activeLoadPromise) {
        return activeLoadPromise;
      }
      activeLoadPromise = (async () => {
        const gltfLoader = new GLTFLoader();
        const loadGlb = (url: string): Promise<GLTF> =>
          new Promise((resolve, reject) => gltfLoader.load(url, resolve, undefined, reject));

        const [baseGltf, lookAroundGltf, talking1Gltf, talking2Gltf, wavingGltf] = await Promise.all([
          loadGlb("/3d-animation/Idle.glb"),
          loadGlb("/3d-animation/Look Around.glb").catch(() => null),
          loadGlb("/3d-animation/Talking1.glb").catch(() => null),
          loadGlb("/3d-animation/Talking2.glb").catch(() => null),
          loadGlb("/3d-animation/Waving.glb").catch(() => null),
        ]);

        const clips: Record<string, THREE.AnimationClip> = {};
        if (baseGltf.animations?.[0]) {
          const clip = baseGltf.animations[0];
          clip.name = "idle";
          clips.idle = clip;
        }
        if (lookAroundGltf?.animations?.[0]) {
          const clip = lookAroundGltf.animations[0];
          clip.name = "look-around";
          clips["look-around"] = clip;
        }
        if (talking1Gltf?.animations?.[0]) {
          const clip = talking1Gltf.animations[0];
          clip.name = "talking";
          clips.talking = clip;
        }
        if (talking2Gltf?.animations?.[0]) {
          const clip = talking2Gltf.animations[0];
          clip.name = "talking2";
          clips.talking2 = clip;
        }
        if (wavingGltf?.animations?.[0]) {
          const clip = wavingGltf.animations[0];
          clip.name = "waving";
          clips.waving = clip;
        }

        cachedBaseGltf = baseGltf;
        cachedClips = clips;
        return { baseGltf, clips };
      })();

      return activeLoadPromise;
    }

    let characterRoot: THREE.Group | null = null;

    async function loadAssets() {
      try {
        const { baseGltf, clips } = await getOrFetchAssets();
        if (isDestroyed) return;

        // Clone character root with full SkinnedMesh & Skeleton bone remapping via SkeletonUtils
        characterRoot = SkeletonUtils.clone(baseGltf.scene) as THREE.Group;
        characterRoot.position.set(0, 0, 0);
        characterRoot.rotation.set(0, 0, 0);

        // Keep mesh INVISIBLE until fully posed to guarantee zero T-pose flicker
        characterRoot.visible = false;

        // Normalize model height to exactly 65% of current height (1.66 * 0.65 = 1.079m)
        const RAW_WORLD_HEIGHT = 3.02 * 0.01;
        const TARGET_HEIGHT = 1.66 * 0.65;
        const scale = TARGET_HEIGHT / RAW_WORLD_HEIGHT;
        characterRoot.scale.set(scale, scale, scale);

        // Materials optimization and shadow casting
        characterRoot.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            mesh.frustumCulled = false;
            mesh.castShadow = true;
            mesh.receiveShadow = false;
            if (mesh.material) {
              const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
              mat.roughness = Math.max(mat.roughness ?? 0.5, 0.35);
              mat.needsUpdate = true;
              mesh.material = mat;
            }
          }
        });

        // Add character inside the 360-degree rotatable group
        mascotGroup.add(characterRoot);

        // Initialize Animation Controller
        const controller = new GazzyAnimationController({
          root: characterRoot,
        });
        controllerRef.current = controller;

        // Expose testing handles
        if (typeof window !== "undefined") {
          (window as unknown as { __GAZZY_CONTROLLER?: GazzyAnimationController }).__GAZZY_CONTROLLER = controller;
          (window as unknown as { __NOVA_CONTROLLER?: GazzyAnimationController }).__NOVA_CONTROLLER = controller;
        }

        // Register clips (starts in WAVING on first entry/reload, then auto-transitions to IDLE)
        controller.setupClips(clips);
        controller.mixer.update(0.016);
        characterRoot.updateMatrixWorld(true);

        // Skeleton is now officially posed -> reveal mesh & render initial frame before fading in canvas
        characterRoot.visible = true;
        renderer.render(scene, camera);

        // Reveal canvas smoothly with zero T-pose exposure
        renderer.domElement.style.opacity = "1";
        setIsLoading(false);
        onLoadedRef.current?.();
      } catch (err) {
        console.error("Failed to load Gazzy 3D mascot assets:", err);
        if (!isDestroyed) {
          setLoadError("Unable to load 3D character. Please refresh.");
          setIsLoading(false);
        }
      }
    }

    loadAssets();

    // 7. Interactive 360-Degree Horizontal Scrolling, Dragging & Cursor Parallax
    let mouseTargetX = 0;
    let mouseTargetY = 0.76;

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      isDragging = true;
      lastPointerX = e.clientX;
      totalDragDistance = 0;
      angularVelocity = 0;

      try {
        container.setPointerCapture(e.pointerId);
      } catch {}
      container.style.cursor = "grabbing";
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (isDragging) {
        const deltaX = e.clientX - lastPointerX;
        totalDragDistance += Math.abs(deltaX);

        // Sensitivity: ~0.7 degrees (0.012 rad) per pixel dragged
        const DRAG_SENSITIVITY = 0.012;
        targetRotationY += deltaX * DRAG_SENSITIVITY;
        angularVelocity = deltaX * DRAG_SENSITIVITY;
        lastPointerX = e.clientX;

        // If moved more than 6px, mark as drag to suppress the upcoming click event
        if (totalDragDistance > 6) {
          suppressClickRef.current = true;
        }
      } else if (interactiveRef.current) {
        // Subtle cursor parallax when not dragging
        const rect = container.getBoundingClientRect();
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
        mouseTargetX = nx * 0.05;
        mouseTargetY = 0.76 + ny * 0.025;
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!isDragging) return;
      isDragging = false;
      try {
        container.releasePointerCapture(e.pointerId);
      } catch {}
      container.style.cursor = "grab";

      if (totalDragDistance > 6) {
        // Keep suppress flag active briefly to ignore the browser click event
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 150);
      } else {
        suppressClickRef.current = false;
      }
    };

    const handlePointerCancel = () => {
      isDragging = false;
      container.style.cursor = "grab";
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 150);
    };

    // Horizontal wheel scroll listener (e.g. trackpad horizontal scroll or shift-wheel)
    const handleWheel = (e: WheelEvent) => {
      const dx =
        Math.abs(e.deltaX) > 0.5
          ? e.deltaX
          : e.shiftKey
          ? e.deltaY
          : e.deltaX || e.deltaY * 0.45;

      if (Math.abs(dx) > 0.1) {
        e.preventDefault();
        const WHEEL_SENSITIVITY = 0.006;
        targetRotationY += dx * WHEEL_SENSITIVITY;
        angularVelocity += dx * 0.0015;
      }
    };

    container.addEventListener("pointerdown", handlePointerDown);
    container.addEventListener("pointermove", handlePointerMove);
    container.addEventListener("pointerup", handlePointerUp);
    container.addEventListener("pointercancel", handlePointerCancel);
    container.addEventListener("wheel", handleWheel, { passive: false });

    // 8. Render & Animation Loop
    const clock = new THREE.Clock();
    let currentLookX = 0;
    let currentLookY = 0.76;

    const animate = () => {
      if (isDestroyed) return;
      animFrameId = requestAnimationFrame(animate);

      const delta = clock.getDelta();

      // Update animation controller
      if (controllerRef.current) {
        controllerRef.current.update(delta, audioLevelRef.current);
      }

      // 360-Degree Horizontal Rotation Physics & Inertia
      if (!isDragging) {
        targetRotationY += angularVelocity;
        angularVelocity *= 0.92; // smooth momentum decay
        if (Math.abs(angularVelocity) < 0.00005) {
          angularVelocity = 0;
        }
      }
      currentRotationY += (targetRotationY - currentRotationY) * 0.12;
      mascotGroup.rotation.y = currentRotationY;

      // Smooth cursor parallax
      if (interactiveRef.current) {
        currentLookX += (mouseTargetX - currentLookX) * 0.06;
        currentLookY += (mouseTargetY - currentLookY) * 0.06;
        camera.position.x = currentLookX;
        camera.position.y = currentLookY;
        camera.lookAt(0, 0.72, 0);
      }

      renderer.render(scene, camera);
    };

    animFrameId = requestAnimationFrame(animate);

    // 9. Resize Handler
    const handleResize = () => {
      if (!container || isDestroyed) return;
      const w = container.clientWidth || 240;
      const h = container.clientHeight || 280;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    window.addEventListener("resize", handleResize);

    // Cleanup
    return () => {
      isDestroyed = true;
      cancelAnimationFrame(animFrameId);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("keydown", handleUserInteraction);
      window.removeEventListener("touchstart", handleUserInteraction);
      container.removeEventListener("pointerdown", handleUserInteraction);
      container.removeEventListener("pointerdown", handlePointerDown);
      container.removeEventListener("pointermove", handlePointerMove);
      container.removeEventListener("pointerup", handlePointerUp);
      container.removeEventListener("pointercancel", handlePointerCancel);
      container.removeEventListener("wheel", handleWheel);

      if (renderer.domElement) {
        renderer.domElement.style.opacity = "0";
      }

      if (controllerRef.current) {
        controllerRef.current.dispose();
      }

      if (characterRoot && mascotGroup) {
        mascotGroup.remove(characterRoot);
      }

      // Dispose ONLY the locally created receiver and contact planes (NEVER shared model geometries/materials)
      shadowReceiverGeo.dispose();
      shadowReceiverMat.dispose();
      contactShadowGeo.dispose();
      contactShadowTex.dispose();
      contactShadowMat.dispose();
      renderer.dispose();

      if (renderer.domElement && container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [handleUserInteraction]);

  const handleContainerClick = (e: React.MouseEvent) => {
    if (suppressClickRef.current) {
      e.stopPropagation();
      return;
    }
    if (interactiveRef.current && onClickRef.current) {
      onClickRef.current();
    }
  };

  if (!hasWebGL) {
    return (
      <div
        className={`w-[230px] sm:w-[260px] h-[260px] sm:h-[290px] flex flex-col items-center justify-center p-3 text-center bg-stone-50 rounded-2xl border border-stone-200 select-none ${className}`}
        aria-label="3D graphics disabled"
      >
        <span className="text-[10.5px] text-stone-500 font-dm-sans">
          3D preview unavailable on this browser.
        </span>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onClick={handleContainerClick}
      aria-label="Gazzy 3D AI Companion Mascot"
      className={`group relative w-[230px] sm:w-[260px] h-[260px] sm:h-[290px] select-none cursor-grab active:cursor-grabbing touch-none ${className}`}
      style={{
        filter: "drop-shadow(0 10px 22px rgba(70, 25, 15, 0.12))",
      }}
    >
      {/* Loading Spinner */}
      {isLoading && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none"
          aria-hidden="true"
        >
          <div className="w-5 h-5 border-2 border-[#701A23] border-t-transparent rounded-full animate-spin" />
          <span className="text-[9.5px] font-medium text-[#701A23] mt-1.5 font-dm-sans">
            Loading Gazzy...
          </span>
        </div>
      )}

      {/* Error State */}
      {loadError && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center p-2 text-center bg-amber-50/90 rounded-2xl border border-amber-200"
          role="alert"
        >
          <span className="text-[9.5px] text-amber-900 font-medium font-dm-sans">
            {loadError}
          </span>
        </div>
      )}
    </div>
  );
}

/** Backward-compatibility export */
export { GazzyMascot as NovaMascot };
