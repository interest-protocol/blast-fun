// Never start wallet providers or pricing SDKs in the component explorer.
export default function OfflineBridge({signedIn}) {
  return <p>{signedIn ? 'Connected fixture' : 'Signed out'} · Live quotes are disabled. See BridgeView for the simulated flow.</p>;
}
