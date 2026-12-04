import * as THREE from "three";

export type GazzyAnimState =
  | "GREETING"
  | "WAVING"
  | "IDLE"
  | "SPEAKING_A"
  | "SPEAKING_B"
  | "SPEAKING"
  | "LISTENING"
  | "THINKING"
  | "LOOK_AROUND"
  | "CLOSING"
  | "idle"
  | "opening"
  | "language_selection"
  | "connecting"
  | "thinking"
  | "listening"
  | "speaking"
  | "interrupted"
  | "error"
  | "closing"
  | "look-around"
  | "look_around"
  | "waving";

/** Backward-compatibility alias */
export type NovaAnimState = GazzyAnimState;

export interface GazzyControllerOptions {
  root: THREE.Object3D;
  onStateChange?: (state: GazzyAnimState) => void;
  gestureMinIntervalMs?: number;
  gestureMaxIntervalMs?: number;
}

/** Inactivity gesture intervals */
export const GESTURE_MIN_INTERVAL_MS = 18000;
export const GESTURE_MAX_INTERVAL_MS = 35000;

const RESTING_X = 0;
const ONE_SHOT_FADE_S = 0.9;
// The live state briefly leaves "speaking" between audio chunks; waiting this long keeps the talking loop running through those gaps.
const SPEAKING_STOP_GRACE_S = 0.8;
// Talking1 and Talking2 are each seamless loops (start pose = end pose), so they only swap at a loop boundary after this long.
const MIN_TALK_STYLE_HOLD_S = 8;

export interface BoneTransformSnapshot {
  rotation: THREE.Euler;
  position: THREE.Vector3;
}

/**
 * Global application-lifecycle wave lock.
 * Ensures the waving animation executes STRICTLY ONLY ONCE across the entire loaded application session.
 * Waving can NEVER happen again during user interactions, navigation, or re-renders until an entire page reload (F5 / browser refresh) occurs.
 */
let hasAppPerformedInitialWave = false;

export function hasGazzyAlreadyWaved(): boolean {
  if (hasAppPerformedInitialWave) return true;
  if (
    typeof window !== "undefined" &&
    (window as unknown as { __GAZZY_HAS_WAVED_APP?: boolean }).__GAZZY_HAS_WAVED_APP
  ) {
    return true;
  }
  return false;
}

export function markGazzyWaveCompleted(): void {
  hasAppPerformedInitialWave = true;
  if (typeof window !== "undefined") {
    (window as unknown as { __GAZZY_HAS_WAVED_APP?: boolean }).__GAZZY_HAS_WAVED_APP = true;
  }
}

/** Reset function only for automated testing */
export function __resetGazzyWaveLockForTesting(): void {
  hasAppPerformedInitialWave = false;
  if (typeof window !== "undefined") {
    delete (window as unknown as { __GAZZY_HAS_WAVED_APP?: boolean }).__GAZZY_HAS_WAVED_APP;
  }
}

/**
 * GazzyAnimationController:
 * Central animation state machine for Gazzy mascot.
 * Orchestrates seamless looping and smooth cross-fading across animations:
 *  - Normal Idle (natural 8.3s idle loop from Idle.glb)
 *  - Look Around (inquisitive observation / thinking gesture)
 *  - Talking 1 (conversational speaking style A)
 *  - Talking 2 (expressive speaking style B)
 *
 * Guaranteed 0% T-pose popping via clamped actions and continuous crossfades.
 */
export class GazzyAnimationController {
  public readonly mixer: THREE.AnimationMixer;
  public readonly root: THREE.Object3D;
  private actions: Map<string, THREE.AnimationAction> = new Map();

  private currentState: GazzyAnimState = "IDLE";
  private previousState: GazzyAnimState | null = null;
  private activeAction: THREE.AnimationAction | null = null;
  private idleAction: THREE.AnimationAction | null = null;
  private onStateChange?: (state: GazzyAnimState) => void;

  // Key humanoid bones
  public readonly bones: {
    head: THREE.Object3D | null;
    neck: THREE.Object3D | null;
    spine: THREE.Object3D | null;
    hips: THREE.Object3D | null;
  };
  private baseTransforms: Map<string, BoneTransformSnapshot> = new Map();

  private clock: number = 0;
  private isDisposed: boolean = false;

  // Conversational speaking alternation
  private talkingStyle: "A" | "B" = "A";
  private talkingDurationInStyle: number = 0;
  private lastTalkClipTime: number = 0;
  private isAssistantSpeaking: boolean = false;
  private speakingStopAt: number | null = null;

  // Inactivity look-around timer
  private readonly gestureMinMs: number;
  private readonly gestureMaxMs: number;
  private nextGestureTime: number = 0;

  constructor(options: GazzyControllerOptions) {
    this.root = options.root;
    this.onStateChange = options.onStateChange;
    this.gestureMinMs = options.gestureMinIntervalMs ?? GESTURE_MIN_INTERVAL_MS;
    this.gestureMaxMs = options.gestureMaxIntervalMs ?? GESTURE_MAX_INTERVAL_MS;

    this.mixer = new THREE.AnimationMixer(this.root);

    // Locate standard humanoid bones (supporting with or without colon)
    const findBone = (name: string): THREE.Object3D | null => {
      return (
        this.root.getObjectByName(`mixamorig:${name}`) ||
        this.root.getObjectByName(`mixamorig${name}`) ||
        this.root.getObjectByName(name) ||
        null
      );
    };

    this.bones = {
      head: findBone("Head"),
      neck: findBone("Neck"),
      spine: findBone("Spine1") || findBone("Spine"),
      hips: findBone("Hips"),
    };

    // Snapshot base transforms for procedural additive rotations
    for (const [key, bone] of Object.entries(this.bones)) {
      if (bone) {
        this.baseTransforms.set(key, {
          rotation: bone.rotation.clone(),
          position: bone.position.clone(),
        });
      }
    }

    this.scheduleNextGesture();
    this.mixer.addEventListener("finished", this.handleActionFinished);
  }

  private scheduleNextGesture() {
    const delay =
      this.gestureMinMs +
      Math.random() * (this.gestureMaxMs - this.gestureMinMs);
    this.nextGestureTime = Date.now() + delay;
  }

  private handleActionFinished = () => {
    if (this.isDisposed) return;

    // When a one-shot gesture (WAVING, LOOK_AROUND, GREETING, CLOSING) finishes, smoothly return to IDLE
    if (
      this.currentState === "LOOK_AROUND" ||
      this.currentState === "GREETING" ||
      this.currentState === "WAVING" ||
      this.currentState === "CLOSING" ||
      this.currentState === "THINKING"
    ) {
      this.scheduleNextGesture();
      this.setState("IDLE", false);
    }
  };

  /**
   * Registers an AnimationClip into the controller's action map.
   */
  public registerClip(id: string, clip: THREE.AnimationClip): THREE.AnimationAction {
    const action = this.mixer.clipAction(clip);
    action.enabled = true;

    if (id === "look-around" || id === "waving" || id === "greeting") {
      // Look around & waving are played as one-shot gestures with smooth transition back to idle
      action.setLoop(THREE.LoopOnce, 1);
      // Hold the last pose: unclamped, three.js disables the action on finish, so the
      // rig drops to bind pose (T-pose) while idle fades in from weight 0.
      action.clampWhenFinished = true;
    } else {
      // Looping animations: idle (Normal Idle), talking (Talking1), talking2 (Talking2)
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
    }

    this.actions.set(id, action);

    if (id === "idle") {
      this.idleAction = action;
    }

    return action;
  }

  /**
   * Bulk register loaded clips.
   */
  public setupClips(clips: Record<string, THREE.AnimationClip>) {
    for (const [id, clip] of Object.entries(clips)) {
      this.registerClip(id, clip);
    }

    // Baseline idle action is registered
    if (this.idleAction) {
      this.idleAction.reset();
      this.idleAction.enabled = true;
      this.idleAction.setEffectiveWeight(1);
      this.idleAction.play();
      this.activeAction = this.idleAction;
    }

    // STRICT RULE: Waving is played ONLY ONCE on initial application load.
    // After that single wave, waving is NEVER played again until the entire page reloads!
    const canWave = !hasGazzyAlreadyWaved() && this.actions.has("waving");

    if (canWave) {
      markGazzyWaveCompleted();
      const wavingAction = this.actions.get("waving")!;
      wavingAction.reset();
      wavingAction.enabled = true;
      wavingAction.setEffectiveWeight(1);
      wavingAction.play();
      if (this.idleAction) {
        this.idleAction.stop();
      }
      this.activeAction = wavingAction;
      this.currentState = "WAVING";
      this.onStateChange?.("WAVING");
    } else {
      // Already waved in this application session -> strictly stay in IDLE
      this.currentState = "IDLE";
      this.setState("IDLE", true);
    }

    // Immediately evaluate first frame so skeleton is posed from frame 0
    this.mixer.update(0.016);
  }

  public getState(): GazzyAnimState {
    return this.currentState;
  }

  public notifyUserInteraction() {
    this.scheduleNextGesture();
  }

  public triggerGreeting() {
    this.notifyUserInteraction();
    // STRICT RULE: Never trigger waving on interaction!
    this.setState("IDLE", false);
  }

  public playLookAround() {
    if (this.currentState !== "IDLE") return;
    this.setState("LOOK_AROUND", false);
  }

  /**
   * Notification from the live voice system when Gazzy speech starts or stops.
   */
  public setAssistantSpeaking(isSpeaking: boolean) {
    if (isSpeaking) {
      this.speakingStopAt = null;
      this.isAssistantSpeaking = true;
      this.notifyUserInteraction();
      // Already talking: keep the running loop instead of restarting it from frame 0.
      if (this.isTalkingState()) return;
      this.talkingStyle = Math.random() > 0.5 ? "A" : "B";
      this.setState(this.talkingStyle === "A" ? "SPEAKING_A" : "SPEAKING_B", false);
    } else if (this.isAssistantSpeaking && this.speakingStopAt === null) {
      this.speakingStopAt = this.clock + SPEAKING_STOP_GRACE_S;
    }
  }

  public isTalkingState(): boolean {
    return (
      this.currentState === "SPEAKING_A" ||
      this.currentState === "SPEAKING_B" ||
      this.currentState === "SPEAKING"
    );
  }

  /**
   * Immediate user interruption: smoothly snaps speaking animation back to LISTENING in <0.1s.
   */
  public interrupt() {
    this.isAssistantSpeaking = false;
    this.speakingStopAt = null;
    this.notifyUserInteraction();
    this.setState("LISTENING", true);
  }

  /**
   * Smoothly crossfades between actions without dropping to bind pose.
   */
  public setState(nextState: GazzyAnimState, immediate: boolean = false) {
    if (this.isDisposed) return;

    // STRICT GUARD: If waving has already been performed in this app lifecycle, block any attempt to wave again!
    if (nextState === "WAVING" || nextState === "waving") {
      if (hasGazzyAlreadyWaved()) {
        nextState = "IDLE";
      }
    }

    if (this.currentState === nextState && !immediate) return;

    // Keep character centered
    this.root.position.set(RESTING_X, 0, 0);
    this.root.rotation.set(0, 0, 0);

    this.previousState = this.currentState;
    this.currentState = nextState;
    this.onStateChange?.(nextState);

    let targetClipName: string = "idle";

    switch (nextState) {
      case "WAVING":
      case "waving":
        // WAVING is strictly for the initial entry/reload one-shot wave
        targetClipName = (!hasGazzyAlreadyWaved() && this.actions.has("waving")) ? "waving" : "idle";
        break;
      case "GREETING":
        targetClipName = this.actions.has("look-around") ? "look-around" : "idle";
        break;
      case "IDLE":
      case "LISTENING":
        targetClipName = "idle";
        break;
      case "SPEAKING":
      case "SPEAKING_A":
        targetClipName = this.actions.has("talking") ? "talking" : "idle";
        this.talkingDurationInStyle = 0;
        this.lastTalkClipTime = 0;
        break;
      case "SPEAKING_B":
        targetClipName = this.actions.has("talking2") ? "talking2" : "idle";
        this.talkingDurationInStyle = 0;
        this.lastTalkClipTime = 0;
        break;
      case "THINKING":
      case "LOOK_AROUND":
        targetClipName = this.actions.has("look-around") ? "look-around" : "idle";
        break;
      case "CLOSING":
        targetClipName = this.actions.has("look-around") ? "look-around" : "idle";
        break;
      default:
        targetClipName = "idle";
    }

    const nextAction = this.actions.get(targetClipName);
    if (!nextAction) return;

    if (this.activeAction && this.activeAction !== nextAction) {
      const prevAction = this.activeAction;
      // One-shot gestures end ~20-70deg away from idle's pose (and drift the hips), so they need a long blend
      const crossfadeDuration = immediate
        ? 0.1
        : prevAction.loop === THREE.LoopOnce
        ? ONE_SHOT_FADE_S
        : 0.45;

      nextAction.reset();
      nextAction.enabled = true;
      nextAction.setEffectiveTimeScale(1);
      nextAction.setEffectiveWeight(1);
      nextAction.play();

      // warp=false guarantees zero time distortion or sudden pop on clamped actions
      prevAction.crossFadeTo(nextAction, crossfadeDuration, false);
      this.activeAction = nextAction;
    } else if (!this.activeAction) {
      nextAction.reset();
      nextAction.enabled = true;
      nextAction.setEffectiveWeight(1);
      nextAction.play();
      this.activeAction = nextAction;
    }
  }

  /**
   * Main per-frame update loop.
   */
  public update(delta: number, audioLevel: number = 0) {
    if (this.isDisposed) return;

    // Safety check: ensure rig is always driven by an active action (never drop to bind pose)
    if (this.idleAction && (!this.activeAction || !this.activeAction.isRunning())) {
      this.idleAction.enabled = true;
      this.idleAction.setEffectiveWeight(1);
      this.idleAction.play();
      this.activeAction = this.idleAction;
    }

    // Clamp delta to prevent time-jump pops on frame lag
    const clampedDelta = Math.min(delta, 0.05);
    this.clock += clampedDelta;

    // 1. Advance skeletal animation mixer
    this.mixer.update(clampedDelta);

    // 1b. Start blending a one-shot gesture into idle BEFORE it ends (it only holds a dead pose after that)
    const a = this.activeAction;
    if (
      a &&
      a.loop === THREE.LoopOnce &&
      this.currentState !== "IDLE" &&
      a.time >= a.getClip().duration - ONE_SHOT_FADE_S
    ) {
      this.handleActionFinished();
    }

    // 2. Inactivity check: trigger occasional look-around gesture during long idle
    if (this.currentState === "IDLE" && Date.now() >= this.nextGestureTime) {
      this.playLookAround();
    }

    // 3. Leave the talking loop once speech has really stopped (not just paused between audio chunks)
    if (this.speakingStopAt !== null && this.clock >= this.speakingStopAt) {
      this.speakingStopAt = null;
      this.isAssistantSpeaking = false;
      if (this.isTalkingState()) this.setState("IDLE", false);
    }

    // 4. Swap talking style only when the running clip wraps, so the blend starts from its rest pose
    if (this.isAssistantSpeaking && this.isTalkingState() && this.activeAction) {
      const clipTime = this.activeAction.time;
      const wrapped = clipTime < this.lastTalkClipTime;
      this.lastTalkClipTime = clipTime;
      this.talkingDurationInStyle += clampedDelta;
      if (wrapped && this.talkingDurationInStyle >= MIN_TALK_STYLE_HOLD_S) {
        this.talkingStyle = this.talkingStyle === "A" ? "B" : "A";
        this.setState(this.talkingStyle === "A" ? "SPEAKING_A" : "SPEAKING_B", false);
      }
    }

    // 5. Subtle audio reactivity during active listening (procedural breathing removed in favor of normal Idle.glb)
    const head = this.bones.head;

    if (this.currentState === "LISTENING" && audioLevel > 0.05) {
      const audioPhase = this.clock * 2.0;
      const audioIntensity = audioLevel * 0.04;
      if (head) {
        head.rotation.x = -Math.sin(audioPhase) * audioIntensity;
      }
    }
  }

  public dispose() {
    this.isDisposed = true;
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    this.actions.clear();
  }
}

/** Backward-compatibility export */
export { GazzyAnimationController as NovaAnimationController };
