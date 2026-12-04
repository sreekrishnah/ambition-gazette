"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { VoiceState } from "./useVoiceSession";

export type GazzyAnimState =
  | "idle"
  | "opening"
  | "language_selection"
  | "connecting"
  | "thinking"
  | "listening"
  | "speaking"
  | "interrupted"
  | "error"
  | "closing";

interface Gazzy3DViewProps {
  state: VoiceState | GazzyAnimState;
  audioLevel?: number;
  className?: string;
  interactive?: boolean;
  onClick?: () => void;
}

// Particle count inside the glass hourglass
const SAND_PARTICLE_COUNT = 450;

export function Gazzy3DView({
  state,
  audioLevel = 0,
  className = "",
  interactive = true,
  onClick,
}: Gazzy3DViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hasWebGL, setHasWebGL] = useState(true);
  const [isLoaded, setIsLoaded] = useState(false);

  // References for render loop
  const stateRef = useRef<VoiceState | GazzyAnimState>(state);

  const audioLevelRef = useRef<number>(audioLevel);
  // Keep the latest values readable from callbacks and the render loop without writing refs during render.
  useEffect(() => {
    stateRef.current = state;
    audioLevelRef.current = audioLevel;
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // 1. WebGL Support Check
    try {
      const testCanvas = document.createElement("canvas");
      const gl = testCanvas.getContext("webgl") || testCanvas.getContext("experimental-webgl");
      if (!gl) {
        setHasWebGL(false);
        return;
      }
    } catch {
      setHasWebGL(false);
      return;
    }

    // 2. Scene Setup
    const scene = new THREE.Scene();

    const width = container.clientWidth || 180;
    const height = container.clientHeight || 220;

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 50);
    camera.position.set(0, 0.1, 4.6);
    camera.lookAt(0, 0.05, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    // 3. Lighting (Rich warm studio setup with magical rim)
    const ambientLight = new THREE.AmbientLight(0xfff8ee, 1.2);
    scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0xffeedd, 2.2);
    keyLight.position.set(2.5, 4.0, 3.5);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xfed7aa, 1.1);
    fillLight.position.set(-3.0, 1.0, 2.5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 1.6);
    rimLight.position.set(0, 3.5, -3.5);
    scene.add(rimLight);

    const bottomGlow = new THREE.PointLight(0xf59e0b, 1.8, 4.5);
    bottomGlow.position.set(0, -0.6, 0.5);
    scene.add(bottomGlow);

    // 4. Sand Particles System (Live dynamic sand physics)
    const sandGeo = new THREE.BufferGeometry();
    const sandPositions = new Float32Array(SAND_PARTICLE_COUNT * 3);
    const sandVelocities = new Float32Array(SAND_PARTICLE_COUNT * 3);

    for (let i = 0; i < SAND_PARTICLE_COUNT; i++) {
      const isUpper = Math.random() > 0.45;
      if (isUpper) {
        // Particles in upper chamber funnel
        const angle = Math.random() * Math.PI * 2;
        const rad = Math.pow(Math.random(), 0.5) * 0.45;
        const y = 0.25 + Math.random() * 0.75;
        sandPositions[i * 3] = Math.cos(angle) * rad * ((y - 0.1) / 0.8);
        sandPositions[i * 3 + 1] = y;
        sandPositions[i * 3 + 2] = Math.sin(angle) * rad * ((y - 0.1) / 0.8);
        sandVelocities[i * 3 + 1] = -0.008 - Math.random() * 0.012;
      } else {
        // Particles in lower chamber pile
        const angle = Math.random() * Math.PI * 2;
        const rad = Math.pow(Math.random(), 0.6) * 0.55;
        const y = -0.5 - Math.random() * 0.5;
        sandPositions[i * 3] = Math.cos(angle) * rad;
        sandPositions[i * 3 + 1] = y;
        sandPositions[i * 3 + 2] = Math.sin(angle) * rad;
        sandVelocities[i * 3 + 1] = -0.001 - Math.random() * 0.003;
      }
    }
    sandGeo.setAttribute("position", new THREE.BufferAttribute(sandPositions, 3));

    const sandMat = new THREE.PointsMaterial({
      color: 0xfef08a,
      size: 0.045,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
    });
    const sandPoints = new THREE.Points(sandGeo, sandMat);
    scene.add(sandPoints);

    // 5. Load GLB Model
    let modelRoot: THREE.Group | null = null;
    let bodyPivot: THREE.Object3D | null = null;
    let mouthMesh: THREE.Mesh | null = null;
    let eyeLeft: THREE.Object3D | null = null;
    let eyeRight: THREE.Object3D | null = null;
    let eyebrowLeft: THREE.Object3D | null = null;
    let eyebrowRight: THREE.Object3D | null = null;
    let armLeft: THREE.Object3D | null = null;
    let armRight: THREE.Object3D | null = null;
    let floatingOrb: THREE.Object3D | null = null;
    let upperRing: THREE.Object3D | null = null;
    let capeBack: THREE.Object3D | null = null;

    const loader = new GLTFLoader();
    loader.load(
      "/models/gazzy.glb",
      (gltf) => {
        modelRoot = gltf.scene;
        scene.add(modelRoot);

        // Find key nodes for runtime manipulation
        bodyPivot = modelRoot.getObjectByName("BodyPivot") || null;
        mouthMesh = (modelRoot.getObjectByName("MouthJaw") as THREE.Mesh) || null;
        eyeLeft = modelRoot.getObjectByName("EyeLeft") || null;
        eyeRight = modelRoot.getObjectByName("EyeRight") || null;
        eyebrowLeft = modelRoot.getObjectByName("EyebrowLeft") || null;
        eyebrowRight = modelRoot.getObjectByName("EyebrowRight") || null;
        armLeft = modelRoot.getObjectByName("ArmLeft") || null;
        armRight = modelRoot.getObjectByName("ArmRight") || null;
        floatingOrb = modelRoot.getObjectByName("FloatingDecorativeOrb") || null;
        upperRing = modelRoot.getObjectByName("CircularUpperRing") || null;
        capeBack = modelRoot.getObjectByName("BurgundyCape") || null;

        setIsLoaded(true);
      },
      undefined,
      (err) => {
        console.error("Failed to load Gazzy GLB:", err);
      }
    );

    // 6. Animation Variables
    let animId = 0;
    const clock = new THREE.Clock();
    let nextBlinkTime = 2.5;
    const blinkDuration = 0.16;
    let blinkTimer = 0;
    let isBlinking = false;
    let currentMouthOpen = 0;
    let currentHeadTilt = 0;
    let currentLean = 0;
    let currentArmRightY = 0;
    let currentArmLeftZ = 0;

    // Reduced motion media query check
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // 7. Render Loop
    const render = () => {
      animId = requestAnimationFrame(render);

      const dt = Math.min(clock.getDelta(), 0.1);
      const elapsed = clock.getElapsedTime();
      const currentState = stateRef.current;
      const audio = audioLevelRef.current;

      // Check visibility
      if (document.visibilityState === "hidden") return;

      // A. Sand Particle Simulation
      const posAttr = sandGeo.attributes.position as THREE.BufferAttribute;
      const posArray = posAttr.array as Float32Array;

      // Agitation scales with speech and active state
      const agitation =
        currentState === "speaking"
          ? 1.8 + audio * 1.5
          : currentState === "thinking" || currentState === "connecting"
          ? 2.2
          : 0.9;

      for (let i = 0; i < SAND_PARTICLE_COUNT; i++) {
        const idx = i * 3;
        posArray[idx + 1] += sandVelocities[idx + 1] * dt * 45 * agitation;

        // Neck constriction at y ~ 0.05
        const curY = posArray[idx + 1];
        if (curY > -0.05 && curY < 0.2) {
          posArray[idx] *= 0.96;
          posArray[idx + 2] *= 0.96;
        }

        // Particle reached bottom of lower chamber: respawn at top funnel
        if (posArray[idx + 1] < -1.05) {
          posArray[idx + 1] = 0.88 + Math.random() * 0.15;
          const a = Math.random() * Math.PI * 2;
          const r = Math.pow(Math.random(), 0.5) * 0.45;
          posArray[idx] = Math.cos(a) * r;
          posArray[idx + 2] = Math.sin(a) * r;
        }
      }
      posAttr.needsUpdate = true;

      // B. Autonomous Blinking Logic
      if (!isBlinking && elapsed > nextBlinkTime) {
        isBlinking = true;
        blinkTimer = 0;
        nextBlinkTime = elapsed + 3.0 + Math.random() * 3.5;
      }

      let blinkScale = 1.0;
      if (isBlinking) {
        blinkTimer += dt;
        const progress = blinkTimer / blinkDuration;
        if (progress >= 1.0) {
          isBlinking = false;
          blinkScale = 1.0;
        } else {
          // Down and up triangular curve
          const val = progress < 0.5 ? progress * 2 : (1.0 - progress) * 2;
          blinkScale = Math.max(0.05, 1.0 - val * 0.95);
        }
      }

      if (eyeLeft && eyeRight) {
        eyeLeft.scale.y = blinkScale;
        eyeRight.scale.y = blinkScale;
      }

      // C. Speaking Lip-Sync (Audio Amplitude driven with spring damping)
      let targetMouthOpen = 0;
      if (currentState === "speaking") {
        // High responsiveness to speech audio level
        targetMouthOpen = Math.min(1.0, Math.max(0.1, audio * 2.2));
      } else if (currentState === "thinking") {
        targetMouthOpen = 0.08;
      } else {
        targetMouthOpen = 0;
      }
      currentMouthOpen += (targetMouthOpen - currentMouthOpen) * 0.35;

      if (mouthMesh) {
        // Update morph target on mouth
        if (mouthMesh.morphTargetInfluences && mouthMesh.morphTargetInfluences.length > 0) {
          mouthMesh.morphTargetInfluences[0] = currentMouthOpen;
        }
        // Vertical scale fallback if needed
        mouthMesh.scale.y = 1.0 + currentMouthOpen * 0.8;
      }

      // D. Animation State Machine Behaviors
      let targetLean = 0;
      let targetHeadTilt = 0;
      let targetArmRightY = 0;
      let targetArmLeftZ = 0;
      let floatAmp = prefersReducedMotion ? 0.02 : 0.06;
      let floatFreq = 1.8;

      switch (currentState) {
        case "idle":
          floatFreq = 1.6;
          targetLean = 0;
          targetHeadTilt = Math.sin(elapsed * 0.8) * 0.04;
          targetArmRightY = Math.sin(elapsed * 1.5) * 0.05;
          targetArmLeftZ = 0;
          break;

        case "opening":
        case "language_selection":
          // Perked up, looking slightly towards top speech bubble
          floatFreq = 2.0;
          targetLean = -0.06;
          targetHeadTilt = 0.08;
          targetArmRightY = 0.22;
          targetArmLeftZ = -0.15;
          break;

        case "connecting":
          // Hands brought closer, subtle focused oscillation
          floatFreq = 2.8;
          floatAmp = 0.04;
          targetLean = 0.05;
          targetArmRightY = -0.12;
          targetArmLeftZ = 0.22;
          break;

        case "thinking":
          // Curious head tilt, right hand near chin
          floatFreq = 1.4;
          targetHeadTilt = 0.18;
          targetLean = -0.08;
          targetArmRightY = 0.35;
          targetArmLeftZ = -0.08;
          if (eyebrowRight) eyebrowRight.position.y = 0.28;
          if (eyebrowLeft) eyebrowLeft.position.y = 0.22;
          break;

        case "listening":
          // Attentive forward lean directly facing user, subtle breathing
          floatFreq = 1.2;
          floatAmp = 0.025;
          targetLean = 0.12;
          targetHeadTilt = Math.sin(elapsed * 1.2) * 0.02;
          targetArmRightY = 0.08;
          targetArmLeftZ = 0.05;
          if (eyebrowLeft) eyebrowLeft.position.y = 0.25;
          if (eyebrowRight) eyebrowRight.position.y = 0.25;
          break;

        case "speaking":
          // Active gestures, nodding, hand accents synced to audio
          floatFreq = 2.4;
          floatAmp = 0.05;
          targetLean = 0.04 + audio * 0.08;
          targetHeadTilt = Math.sin(elapsed * 4.5) * (0.04 + audio * 0.08);
          targetArmRightY = 0.25 + Math.sin(elapsed * 5.0) * (0.12 + audio * 0.15);
          targetArmLeftZ = Math.sin(elapsed * 3.5) * 0.12;
          break;

        case "interrupted":
          // Instant snap backwards to listening
          targetLean = -0.05;
          targetHeadTilt = 0;
          targetArmRightY = 0;
          currentMouthOpen = 0;
          break;

        case "error":
          // Gentle concerned lean with furrowed brows
          targetLean = 0.02;
          targetHeadTilt = -0.12;
          if (eyebrowLeft) eyebrowLeft.rotation.z = -0.25;
          if (eyebrowRight) eyebrowRight.rotation.z = 0.25;
          break;

        case "closing":
          // Gentle settle back
          targetLean = 0;
          targetHeadTilt = 0;
          break;
      }

      // Smooth interpolation of poses
      currentLean += (targetLean - currentLean) * 0.12;
      currentHeadTilt += (targetHeadTilt - currentHeadTilt) * 0.12;
      currentArmRightY += (targetArmRightY - currentArmRightY) * 0.15;
      currentArmLeftZ += (targetArmLeftZ - currentArmLeftZ) * 0.15;

      if (bodyPivot) {
        // Floating sine wave
        const floatY = Math.sin(elapsed * floatFreq) * floatAmp;
        bodyPivot.position.y = floatY;
        bodyPivot.rotation.x = currentLean;
        bodyPivot.rotation.z = currentHeadTilt;

        // Cape sway
        if (capeBack) {
          capeBack.rotation.x = -currentLean * 1.4 + Math.sin(elapsed * 2.2) * 0.05;
        }

        // Orb gentle bob
        if (floatingOrb) {
          floatingOrb.position.y = 1.72 + Math.sin(elapsed * 2.6) * 0.08;
          floatingOrb.rotation.y = elapsed * 1.2;
        }

        // Upper ring slow mystic rotation
        if (upperRing) {
          upperRing.rotation.z = 0.08 + Math.sin(elapsed * 0.8) * 0.05;
        }

        // Arm gestures
        if (armRight) {
          armRight.rotation.x = currentArmRightY;
        }
        if (armLeft) {
          armLeft.rotation.z = currentArmLeftZ;
        }
      }

      renderer.render(scene, camera);
    };

    animId = requestAnimationFrame(render);

    // 8. Resize Handler
    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 180;
      const h = container.clientHeight || 220;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", handleResize);

    // 9. Cleanup
    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", handleResize);

      // Clean Three.js resources
      sandGeo.dispose();
      sandMat.dispose();

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else if (obj.material) {
            obj.material.dispose();
          }
        }
      });

      renderer.dispose();
      if (renderer.domElement.parentElement) {
        renderer.domElement.parentElement.removeChild(renderer.domElement);
      }
    };
  }, []);

  // WebGL Fallback (Graceful SVG/Canvas 2D representation if WebGL is unsupported)
  if (!hasWebGL) {
    return (
      <div
        onClick={interactive ? onClick : undefined}
        className={`relative w-[150px] h-[190px] flex flex-col items-center justify-center ${
          interactive ? "cursor-pointer" : ""
        } ${className}`}
        role="img"
        aria-label="3D Gazzy Mascot"
      >
        <svg viewBox="0 0 100 130" className="w-full h-full drop-shadow-lg">
          <circle cx="50" cy="35" r="26" fill="rgba(255,255,255,0.25)" stroke="#d4973b" strokeWidth="2" />
          <circle cx="50" cy="90" r="28" fill="rgba(255,255,255,0.25)" stroke="#d4973b" strokeWidth="2" />
          <path d="M 42 55 L 58 55 L 54 70 L 46 70 Z" fill="#f59e0b" />
          <circle cx="42" cy="32" r="4" fill="#241408" />
          <circle cx="58" cy="32" r="4" fill="#241408" />
          <path d="M 45 42 Q 50 48 55 42" stroke="#241408" strokeWidth="2" fill="none" strokeLinecap="round" />
          <ellipse cx="50" cy="98" rx="18" ry="12" fill="#f59e0b" opacity="0.8" />
        </svg>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onClick={interactive ? onClick : undefined}
      className={`relative w-[170px] h-[210px] sm:w-[190px] sm:h-[230px] flex items-center justify-center select-none overflow-visible transition-transform duration-200 ${
        interactive ? "cursor-pointer hover:scale-[1.04] active:scale-[0.98]" : ""
      } ${className}`}
      role="img"
      aria-label="Interactive 3D Gazzy Mascot"
      tabIndex={interactive ? 0 : -1}
      onKeyDown={(e) => {
        if (interactive && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onClick?.();
        }
      }}
    >
      {!isLoaded && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-6 h-6 border-2 border-[#d4973b] border-t-transparent rounded-full animate-spin" />
        </div>
      )}
    </div>
  );
}
