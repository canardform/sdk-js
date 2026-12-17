// Not an entry point of the package (absent from "exports"): shared by mountForm and the React and Vue
// components, never by the site.

// Id prefixes in use on the page (with "is the form still there?"): the first form keeps cf-, the next
// ones get cf-2-, cf-3-… Kept on globalThis so that two copies of the SDK loaded by mistake (CDN and
// bundle, two versions) still share it: the shape of this Map must never change.
const KEY = Symbol.for('canardform.idPrefixes');

function inUse(): Map<string, () => boolean> {
    const page = globalThis as { [KEY]?: Map<string, () => boolean> };
    return (page[KEY] ??= new Map<string, () => boolean>());
}

/**
 * Reserves the id prefix of a form shown in the page, so that several forms never share an id: `cf-` for
 * the first one, then `cf-2-`, `cf-3-`… It is free again after releaseIdPrefix, or once `isThere` says
 * false (a form taken out of the page without destroy).
 */
export function claimIdPrefix(isThere: () => boolean = () => true): string {
    const prefixes = inUse();
    let prefix = 'cf-';
    for (let n = 2; prefixes.get(prefix)?.(); n++) prefix = `cf-${n}-`;
    prefixes.set(prefix, isThere);
    return prefix;
}

/** Frees a prefix reserved by claimIdPrefix. */
export function releaseIdPrefix(prefix: string): void {
    inUse().delete(prefix);
}
