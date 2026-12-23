import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export const AUTO_PROVIDER = "pi-auto-model";
export const AUTO_STATUS = "pi-auto-model";
const VIRTUAL_API = "pi-virtual";
export type Route = { provider: string; id: string; thinkingLevel?: string };

/** "auto" for pi-auto-model, a native virtual model's id ("pilot"), or undefined for a physical model. */
export function routerLabel(model: { provider: string; id: string; api?: string } | undefined): string | undefined {
	if (model?.provider === AUTO_PROVIDER) return "auto";
	return model?.api === VIRTUAL_API ? model.id : undefined;
}

export function waitingForRoute(router: string): string {
	return `${router[0].toUpperCase()}${router.slice(1)}: waiting for a route`;
}

export function autoRoute(status: string | undefined): Route | undefined {
	const value = status?.replace(/\u001b\[[0-9;]*m/g, "");
	const target = value?.match(/^Auto ON · ([^\s/]+)\/([^\s·]+) ·/);
	return target ? { provider: target[1], id: target[2] } : undefined;
}

export function latestRoute(ctx: ExtensionContext): Route | undefined {
	const entries = ctx.sessionManager.getBranch();
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		// Responses before the latest selection came from another model.
		if (entry.type === "model_change") return undefined;
		if (entry.type !== "message" || entry.message.role !== "assistant") continue;
		const message = entry.message;
		// A failed native routing attempt names the virtual model instead of a physical one.
		if (message.provider === AUTO_PROVIDER || message.api === VIRTUAL_API) continue;
		return { provider: message.provider, id: message.model, thinkingLevel: message.thinkingLevel };
	}
	return undefined;
}

export function selectedRoute(ctx: ExtensionContext, status?: string): Route | undefined {
	if (ctx.model?.provider === AUTO_PROVIDER) return autoRoute(status) ?? latestRoute(ctx);
	if (routerLabel(ctx.model)) return latestRoute(ctx);
	return ctx.model ? { provider: ctx.model.provider, id: ctx.model.id } : undefined;
}

export function compactAutoStatus(status: string): string {
	const parts = status.split(" · ");
	return parts.length >= 5 ? [parts[0], parts[2], parts[3]].join(" · ") : status;
}
