export class ClaimUnavailable extends Error {
  constructor() { super("This opportunity is no longer available to claim."); }
}
