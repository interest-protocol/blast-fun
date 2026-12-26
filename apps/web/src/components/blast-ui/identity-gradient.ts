export function identityHue(identity: string): number {
  let hue = 0;
  for (const character of identity) hue = (hue + character.charCodeAt(0)) % 360;
  return hue;
}
