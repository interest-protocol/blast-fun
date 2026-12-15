const consumed = new WeakSet<MouseEvent>();

/** One native approval gesture may authorize only one wallet action. */
export function consumeWalletClick(click: MouseEvent) {
  if (!(click instanceof MouseEvent) || !click.isTrusted || click.type !== "click" ||
      !click.currentTarget || navigator.userActivation?.isActive !== true || consumed.has(click)) {
    throw Error("A fresh approval click is required");
  }
  consumed.add(click);
}
