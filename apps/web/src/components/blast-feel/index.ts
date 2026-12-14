/**
 * The app's FeelProvider owns the animation scope for hold-to-blast and
 * respects reduced motion. Sound effects are disabled, including for accounts
 * with a saved opt-in. AudioMenu manages background music independently.
 */

export { FeelProvider, useFeel, useFeelMotion, useFeelSound, type FeelContextValue } from "./FeelProvider.tsx";
export { holdAriaLabel, holdLabel, useFeelHold, type FeelHold, type FeelHoldOptions, type FeelHoldProps } from "./use-feel-hold.ts";
export {
  FeelHoldGesture,
  holdScopeOnTasks,
  type HoldGestureHost,
  type HoldOutcome,
  type HoldPress,
  type HoldRelease,
  type HoldScope,
  type HoldTimers,
} from "./feel-hold-gesture.ts";
export { feelBarFor, flashBar } from "./feel-ball.ts";
export { useFeelOpenClose } from "./use-feel-open-close.ts";
export {
  FEEL_HOLD_AMOUNTS_USD,
  FEEL_HOLD_ARM_MS,
  FEEL_HOLD_CANCEL_PX,
  FEEL_HOLD_STEP_MS,
  holdAmountUsd,
} from "./feel-hold.ts";
export { feelActive, FeelScope, type FeelActivity } from "./feel-scope.ts";
export {
  adoptAccountSound,
  FEEL_SOUND_DEFAULT,
  FEEL_SOUND_KEY,
  markSoundSaved,
  motionAllowed,
  soundChangeMark,
  soundSavePending,
  startSoundSave,
  useSoundEnabled,
} from "./feel-sound-pref.ts";
export { FEEL_FRESH_GESTURE_MS, FEEL_MONEY_EVENT_MS, FEEL_TAP_MIN_GAP_MS, type FeelPlayOptions } from "./feel-gate.ts";
export type { FeelSignal, FeelVoice } from "./feel-cues.ts";
