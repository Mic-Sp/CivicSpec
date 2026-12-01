export const verificationQueuePath = "/app/review/deliveries";
export const contributionsPath = "/app/builder/contributions";
export const acceptancePath = (id: string) => `/app/owner/projects/${encodeURIComponent(id)}/accept`;
export const reviewDeliveryPath = (id: string) => `${verificationQueuePath}/${encodeURIComponent(id)}`;
