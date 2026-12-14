/**
 * Pure transition styling for scene entrances/exits (Stage C engine).
 * Kept free of React so coverage properties are unit-testable:
 * at every phase the incoming and outgoing scenes together cover the frame
 * (no black root leaking through a wipe/slide gap).
 */
import type {SceneTransitionSpec} from '../schema/scenePlan';

export interface TransitionStyle {
  opacity: number;
  transform?: string;
  clipPath?: string;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Compute the style for a scene given its entrance progress (0..1) and exit
 * progress (0..1). Entrance plays over the first `enter.frames`, exit over
 * the tail `exit.frames` (see computeSequenceLayout).
 */
export const sceneTransitionStyle = (
  enter: SceneTransitionSpec,
  enterP: number,
  exit: SceneTransitionSpec,
  exitP: number
): TransitionStyle => {
  const p = Math.max(0, Math.min(1, enterP));
  const q = Math.max(0, Math.min(1, exitP));

  // Opacity: only fade kind modulates opacity; motion kinds stay opaque.
  let opacity = 1;
  if (enter.kind === 'fade') {
    opacity *= p;
  }
  if (exit.kind === 'fade') {
    opacity *= 1 - q;
  }

  const transforms: string[] = [];
  let clipPath: string | undefined;

  // Entrance motion (plays while p goes 0 → 1).
  if (enter.kind === 'slide-left') {
    transforms.push(`translateX(${lerp(100, 0, p)}%)`);
  } else if (enter.kind === 'slide-right') {
    transforms.push(`translateX(${lerp(-100, 0, p)}%)`);
  } else if (enter.kind === 'zoom') {
    transforms.push(`scale(${lerp(1.06, 1, p)})`);
  } else if (enter.kind === 'wipe') {
    // Reveal from the left edge: keep the left p fraction visible.
    clipPath = `inset(0 ${(1 - p) * 100}% 0 0)`;
  }

  // Exit motion (plays while q goes 0 → 1) — must cover whatever the
  // entrance is not showing yet.
  if (exit.kind === 'slide-left') {
    transforms.push(`translateX(${lerp(0, -100, q)}%)`);
  } else if (exit.kind === 'slide-right') {
    transforms.push(`translateX(${lerp(0, 100, q)}%)`);
  } else if (exit.kind === 'zoom') {
    transforms.push(`scale(${lerp(1, 1.06, q)})`);
  } else if (exit.kind === 'wipe' && q > 0) {
    // Outgoing wipes away left→right: clip its LEFT side so the union with
    // the incoming left-revealing wipe covers the frame exactly.
    clipPath = `inset(0 0 0 ${q * 100}%)`;
  }

  return {
    opacity,
    ...(transforms.length > 0 ? {transform: transforms.join(' ')} : {}),
    ...(clipPath ? {clipPath} : {})
  };
};
