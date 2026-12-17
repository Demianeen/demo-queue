/** The lettering is part of the original London artwork in both orientations. */
export function ShipmasPoster() {
  return <div className="shipmas-poster" role="img" aria-label="Codex Shipmas London. The night bus to Token Town." />;
}

export function ShipmasTicket({ name }: { name: string }) {
  return (
    <p className="shipmas-ticket">
      <span aria-hidden>✦</span>
      {name}
      <span aria-hidden>✦</span>
    </p>
  );
}
