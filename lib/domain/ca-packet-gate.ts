/**
 * The CA packet's release switch (v4.9.0, owner 2026-12-10: "Gate it in code (Recommended)").
 *
 * The packet is built and tested but ships HIDDEN until the owner's legal read of its wording
 * (TX-19). While this is false the /reports/itr card is not rendered and /api/ca-packet answers
 * 404 on every method. A later release turns it on after the read. No imports: client code may
 * import this module.
 */
export const CA_PACKET_ENABLED: boolean = false;

export const CA_PACKET_HELD_MESSAGE = "The CA packet is not available in this version.";
