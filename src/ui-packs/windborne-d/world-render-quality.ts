// Layers 1 and 2 hold invisible collision geometry. This layer stays out of
// secondary passes where the reflected detail would already be blurred.
export const MAIN_VIEW_DETAIL_LAYER = 3;

const resolutionLevels = [1, .88, .76] as const;
const sampleWindow = 1250;

export function createRenderQuality(mobile: boolean) {
  // Bound the WebGL target in pixels so high-density displays can pick a
  // useful ratio without quadrupling the work. The HUD stays at native resolution.
  const pixelBudget = mobile ? 1_900_000 : 3_350_000;
  let level = 0;
  let elapsed = 0;
  let recoveryTime = 0;
  let tryingHigher = false;
  let steadyWindows = 0;
  let sampleTime = 0, slowTime = 0, samples = 0;

  function resetSamples() {
    sampleTime = 0;
    slowTime = 0;
    samples = 0;
  }

  return {
    ratio(width: number, height: number, nativeRatio: number) {
      const budgetRatio = Math.min(nativeRatio, Math.sqrt(pixelBudget / (width * height)));
      return Math.max(Math.min(budgetRatio, .82), budgetRatio * resolutionLevels[level]);
    },
    resetSamples() {
      resetSamples();
      steadyWindows = 0;
    },
    record(frameMs: number) {
      if (frameMs <= 0) return false;
      if (frameMs > 220) {
        // Tab activation and one-off stalls should not change the resolution.
        resetSamples();
        steadyWindows = 0;
        return false;
      }
      elapsed += frameMs;
      sampleTime += frameMs;
      if (frameMs > 21) slowTime += frameMs;
      samples++;
      if (sampleTime < sampleWindow) return false;

      const overloaded = sampleTime / samples > 21 && slowTime > sampleTime * .45;
      const steady = sampleTime / samples < 18.25 && slowTime < sampleTime * .14;
      steadyWindows = steady ? steadyWindows + 1 : 0;
      resetSamples();
      if (overloaded && level + 1 < resolutionLevels.length) {
        level++;
        recoveryTime = elapsed + (tryingHigher ? 30_000 : 8_000);
        tryingHigher = false;
        return true;
      }
      if (level > 0 && steadyWindows >= 5 && elapsed >= recoveryTime) {
        level--;
        steadyWindows = 0;
        tryingHigher = true;
        return true;
      }
      return false;
    },
  };
}
