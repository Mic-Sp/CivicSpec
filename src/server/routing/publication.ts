import "server-only";
export function publicationWindows(now: Date, missionHours: number, partnerHours: number) {
  if (![missionHours, partnerHours].every(value => Number.isInteger(value) && value > 0 && value <= 720)) throw new Error("Specify positive sequential routing durations, up to 720 hours each.");
  return { missionWindowOpens: now, partnerWindowOpens: new Date(now.getTime() + missionHours * 3600000), generalWindowOpens: new Date(now.getTime() + (missionHours + partnerHours) * 3600000) };
}
