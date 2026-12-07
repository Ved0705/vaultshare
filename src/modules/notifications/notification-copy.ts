import type { NotificationEventType } from "../../infrastructure/email/email.service.js";

/**
 * In-app wording for each notification event. Typed against the email event
 * list, so adding an email event without inbox wording fails to compile.
 * `audience` tells the UI where the user should go next.
 */
export const notificationCopy: Record<
    NotificationEventType,
    { title: string; body: string; audience: "owner" | "reader" }
> = {
    SHARE_CREATED: {
        title: "A vault was shared with you",
        body: "Open it in the reader space with the share code and passphrase from the owner.",
        audience: "reader",
    },
    SHARE_REVOKED: {
        title: "Your access to a shared vault was revoked",
        body: "The owner revoked your share. Contact them if you still need access.",
        audience: "reader",
    },
    ACCESS_REQUEST_CREATED: {
        title: "New access request",
        body: "Someone asked for access to one of your vaults.",
        audience: "owner",
    },
    ACCESS_REQUEST_REVIEWED: {
        title: "Your access request was reviewed",
        body: "Check My access requests in the reader space for the result.",
        audience: "reader",
    },
    WRITE_REQUEST_CREATED: {
        title: "New write proposal",
        body: "A reader proposed a change to one of your vaults.",
        audience: "owner",
    },
    WRITE_REQUEST_REVIEWED: {
        title: "Your write proposal was reviewed",
        body: "The vault owner approved or rejected your proposed change.",
        audience: "reader",
    },
    RENEWAL_REQUEST_CREATED: {
        title: "New renewal request",
        body: "A reader asked for more opens or more time on one of your vaults.",
        audience: "owner",
    },
    RENEWAL_REQUEST_REVIEWED: {
        title: "Your renewal request was reviewed",
        body: "Check My renewal requests in the reader space for the result.",
        audience: "reader",
    },
};

export function describeNotification(eventType: string) {
    return (
        notificationCopy[eventType as NotificationEventType] ?? {
            title: "VaultShare notification",
            body: "Something changed in your VaultShare account.",
            audience: "owner" as const,
        }
    );
}
