// Each toast targets this dock, independently of the app's general notifications.
export const KIT_TOASTER_ID = "kit";
export const LIFE_MS = 3600;

let docks = 0;

/** Whether a `KitToaster` is on screen: a kit toast fired without one would wait in sonner's store and greet the next one. */
export function kitDockMounted(): boolean {
  return docks > 0;
}

/** `KitToaster` holds the dock while it is mounted; call the returned function on unmount. */
export function holdKitDock(): () => void {
  docks += 1;
  return () => {
    docks -= 1;
  };
}
