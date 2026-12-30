/*! kslop 1.1.0 */
async function e(e, t) {
	let n = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${e}
${t}`));
	return btoa(String.fromCharCode(...new Uint8Array(n))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
// src/storage.ts
var t = /* @__PURE__ */ new Map();
function n(e) {
	if (t.has(e)) return t.get(e);
	try {
		return localStorage.getItem(e);
	} catch {
		return null;
	}
}
function r(e, n) {
	try {
		localStorage.setItem(e, n), t.delete(e);
	} catch {
		t.set(e, n);
	}
}
function i(e) {
	t.delete(e);
	try {
		localStorage.removeItem(e);
	} catch {}
}
function a(e) {
	try {
		return JSON.parse(n(e) ?? "null");
	} catch {
		return null;
	}
}
var o = (e) => ({
	read() {
		let t = e.map((e) => [e, a(e)]).filter(([, e]) => e !== null);
		return t.length ? Object.fromEntries(t) : null;
	},
	write(t) {
		for (let n of e) n in t ? r(n, JSON.stringify(t[n])) : i(n);
	}
}), s = (e) => `kslop.sync.${e}`, c = (e) => `kslop.play.${e}`, l = (e) => {
	const note = a(s(e));
	return Number.isSafeInteger(note?.schemaVersion) && note.schemaVersion > 0 ? note : null;
}, u = (e, t) => r(s(e), JSON.stringify(t)), d = (e) => a(c(e)),
// src/ui.ts
f = (e) => `
${e} { width: 44px; padding: 0; justify-content: center; }
${e} .name { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }`, p = `
:host { all: initial; --accent: #eceff1; font: 500 14px/1.4 Archivo, system-ui, sans-serif; color: #eceff1; -webkit-font-smoothing: antialiased; }
:host([hidden]) { display: none; }
:host([popover]) { position: fixed; inset: auto max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom)) auto; width: min(420px, 100vw - 32px); overflow: visible; }
* { box-sizing: border-box; margin: 0; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: left; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.badge { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 0 14px 0 8px; background: #14171aeb; border: 1px solid #ffffff24; border-radius: 6px; font-weight: 600; white-space: nowrap; }
${f(".badge.compact")}
@media (max-width: 480px) { ${f(".badge")} }
.face { position: relative; flex: none; width: 28px; height: 28px; }
.face > :first-child { display: grid; place-items: center; width: 100%; height: 100%; border-radius: 4px; background: #2a2f34; object-fit: cover; font-weight: 700; font-size: 13px; }
.face > .anyone { background: radial-gradient(circle at 50% 37%, #c3cad0 5px, #0000 5.5px), radial-gradient(circle at 50% 100%, #c3cad0 10px, #0000 10.5px), #2a2f34; }
.led { position: absolute; right: -3px; bottom: -3px; width: 11px; height: 11px; border-radius: 50%; background: #8b949c; border: 2px solid #14171a; }
.led[data-status=synced] { background: #57d68d; }
.led[data-status=syncing] { background: #57d68d; animation: pulse 1s ease-in-out infinite alternate; }
.led[data-status=conflict], .led[data-status=offline], .led[data-status=too-large], .led[data-status=newer] { background: #f2b544; }
@keyframes pulse { to { opacity: .35; } }
.panel { background: #14171a; border: 1px solid #ffffff24; border-radius: 8px; box-shadow: 0 1px 0 #ffffff14 inset, 0 18px 48px #000a; }
.wrap { position: relative; display: inline-block; }
.menu { position: absolute; top: calc(100% + 8px); left: 0; width: min(300px, 100vw - 32px); padding: 16px; z-index: 1; }
.menu.right { left: auto; right: 0; }
.menu p { color: #a9b1b8; margin-bottom: 14px; }
.menu strong { display: block; font-weight: 600; margin-bottom: 2px; }
.key { display: block; width: 100%; min-height: 44px; padding: 10px 14px; border-radius: 5px; background: #23282d; border: 1px solid #ffffff1f; font-weight: 600; text-align: center; }
.key + .key { margin-top: 8px; }
.key.main { background: var(--accent); border-color: transparent; color: #0b0d0f; }
@media (hover: hover) { .key:hover { filter: brightness(1.12); } .key.main:hover { filter: brightness(1.06); } }
.key:active { transform: translateY(1px); }
.dialog { padding: 20px; }
.dialog h2 { font-size: 18px; line-height: 1.25; font-weight: 650; }
.dialog > p { color: #a9b1b8; margin: 6px 0 16px; }
.copies { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.copy { display: flex; flex-direction: column; padding: 14px; background: #1b1f23; border: 1px solid #ffffff17; border-radius: 6px; }
.copy h3 { font-size: 13px; font-weight: 500; color: #a9b1b8; }
.copy b { font-size: 15px; font-weight: 650; margin: 2px 0 6px; overflow-wrap: anywhere; }
.copy small { font-size: 13px; color: #a9b1b8; font-variant-numeric: tabular-nums; margin-bottom: 14px; }
.copy .key { margin-top: auto; padding-inline: 4px; white-space: nowrap; }
@media (max-width: 440px) { .dialog { padding: 16px; } .copy { padding: 12px 10px 10px; } }
.dialog .later { margin-top: 8px; background: none; }
.panel { animation: rise .18s cubic-bezier(.2, .8, .2, 1); }
@keyframes rise { from { opacity: 0; transform: translateY(6px); } }
@media (prefers-reduced-motion: reduce) { .panel, .led { animation: none !important; } }
`;
function m(e, t = {}, ...n) {
	let r = Object.assign(document.createElement(e), t);
	return r.append(...n), r;
}
var h = [
	"keydown",
	"keyup",
	"pointerdown",
	"touchstart",
	"touchmove",
	"touchend",
	"click"
];
function g(e) {
	let t = m("div");
	e && t.style.setProperty("--accent", e);
	for (let e of h) t.addEventListener(e, (e) => e.stopPropagation(), { passive: !0 });
	let n = t.attachShadow({ mode: "open" });
	return n.append(m("style", { textContent: p })), {
		host: t,
		root: n
	};
}
var _ = {
	guest: ["Playing as a guest", "Your save stays on this device. Sign in to keep it in the cloud and carry on anywhere."],
	syncing: ["Saving to the cloud", "Your save is on this device too."],
	synced: ["Saved to the cloud", "Sign in on another device to carry on from here."],
	offline: ["Cloud out of reach", "Your save is safe on this device and goes up when the connection is back."],
	conflict: ["Two different saves", "This device and the cloud have moved apart. Choose which one to keep."],
	"too-large": ["Save too big for the cloud", "It is safe on this device, but only up to 256 KB can go up."],
	newer: ["Newer save in the cloud", "It was made by a newer version of this game. Reload the page to get it."]
};
function v(e, t, { accent: n, compact: r = !1, align: i = "left" } = {}) {
	let { host: a, root: o } = g(n), s = m("span", { className: "face" }), c = m("i", { className: "led" }), l = m("span", { className: "name" }), u = m("button", {
		className: `badge${r ? " compact" : ""}`,
		type: "button"
	}, s, l), d = m("div", { className: "wrap" }, u), f;
	u.setAttribute("aria-haspopup", "true"), s.setAttribute("aria-hidden", "true"), o.append(d);
	let p = (e, t, n = !1) => m("button", {
		className: n ? "key main" : "key",
		type: "button",
		textContent: e,
		onclick: t
	});
	function h() {
		f?.remove(), f = void 0, u.setAttribute("aria-expanded", "false");
	}
	function v() {
		f?.remove();
		let { status: t, user: n } = e.state, [r, a] = _[t];
		f = m("div", { className: `menu panel ${i}` }, m("strong", { textContent: r }), m("p", { textContent: a })), t === "conflict" && f.append(p("Choose a save", () => {
			h(), e.openConflict();
		}, !0)), n ? f.append(p("Sign out", () => {
			h(), e.signOut();
		})) : f.append(p("Sign in with Google", () => e.openSignIn(), !0)), u.setAttribute("aria-expanded", "true"), d.append(f);
	}
	function y() {
		let { status: t, user: n } = e.state;
		a.hidden = !n && t === "offline";
		let r = n?.avatarUrl ? m("img", {
			src: n.avatarUrl,
			alt: "",
			referrerPolicy: "no-referrer"
		}) : n ? m("span", { textContent: n.name.slice(0, 1).toUpperCase() }) : m("span", { className: "anyone" });
		c.dataset.status = t, s.replaceChildren(r, c), l.textContent = n ? n.name : "Sign in", u.title = _[t][0], f && v();
	}
	u.onclick = () => f ? h() : v(), a.addEventListener("keydown", (e) => {
		e.key === "Escape" && f && (h(), u.focus());
	});
	let b = (e) => {
		e.target !== a && h();
	};
	addEventListener("pointerdown", b);
	let x = e.subscribe(y);
	return y(), t.append(a), () => {
		x(), removeEventListener("pointerdown", b), a.remove();
	};
}
var y = (e) => e < 1024 ? `${e} bytes` : `${Math.round(e / 102.4) / 10} KB`, b = (e) => e === null ? "Time unknown" : new Date(e).toLocaleString(void 0, {
	month: "short",
	day: "numeric",
	hour: "numeric",
	minute: "2-digit"
});
function x(e) {
	let { host: t, root: n } = g(), { cloud: r, local: i } = e.conflict(), a = (t, { detail: n, savedAt: r, bytes: i }, a, o) => m("div", { className: "copy" }, m("h3", { textContent: t }), m("b", { textContent: n ?? y(i) }), m("small", { textContent: b(r) }), m("button", {
		className: "key",
		type: "button",
		textContent: a,
		onclick: () => void e.resolveConflict(o)
	})), o = m("section", { className: "dialog panel" }, m("h2", { textContent: "Which save do you want to keep?" }), m("p", { textContent: "This device and the cloud have moved apart. Neither one changes until you choose." }), m("div", { className: "copies" }, a("Cloud", r, "Keep cloud save", "cloud"), a("This device", i, "Upload local save", "local")), m("button", {
		className: "key later",
		type: "button",
		textContent: "Keep local and decide later",
		onclick: () => e.keepLocal()
	}));
	o.setAttribute("role", "dialog"), o.setAttribute("aria-label", "Which save do you want to keep?"), o.setAttribute("aria-live", "polite"), t.addEventListener("keydown", (t) => {
		t.key === "Escape" && e.keepLocal();
	}), n.append(o), document.body.append(t), t.popover = "manual", t.showPopover();
	let s = null;
	return {
		focus() {
			s ??= document.activeElement, n.querySelector("button").focus();
		},
		close() {
			let e = document.activeElement === t;
			t.remove(), e && s instanceof HTMLElement && s.focus();
		}
	};
}
// src/client.ts
var S = "https://kslop-api.kaushrajesh.com", C = 2500, w = 5e3, T = 6e4, E = class extends Error {}, D = (e) => new TextEncoder().encode(e).length;
function O(t) {
	let { gameId: n, schemaVersion: i, apiBase: o = S, describeSave: s, signInPath: f = "/auth/google/start" } = t, p = t.localStorageKey ?? `kslop.save.${n}`, m = t.storage ?? {
		read: () => a(p),
		write: (e) => r(p, JSON.stringify(e))
	}, h = t.fetch ?? ((e, t) => fetch(e, t)), g = {
		user: null,
		status: "offline"
	}, _ = null, y = null, b, O = -5e3, k = !1, A = Promise.resolve(), j = !1, M = !1, N = !1, P, F, I = /* @__PURE__ */ new Set();
	function L(e) {
		g = {
			...g,
			...e
		}, g.status !== "conflict" && (_ = null, F?.close(), F = void 0);
		for (let e of I) e(g);
	}
	let imported = null, note = l(p) ?? {
		userId: null,
		etag: null,
		sent: null,
		deferred: null,
		savedAt: null,
		schemaVersion: i
	}, update = (changes) => {
		note = { ...note, ...changes };
		u(p, { ...(l(p) ?? note), ...changes });
	}, z = () => {
		let { userId: e, etag: t } = note;
		return e === g.user?.id ? t : null;
	}, B = (e, t) => {
		imported = null, y = t, update({
			userId: g.user.id,
			etag: e
		});
	};
	function V() {
		let e = m.read();
		return e === null ? null : JSON.stringify(e);
	}
	async function H(e, t = {}) {
		let n = await h(`${o}${e}`, {
			credentials: "include",
			...t
		});
		if (n.status === 401) throw new E();
		if (n.status >= 500) throw Error(`The API answered ${n.status}`);
		return n;
	}
	function U(e) {
		return A = A.then(async () => {
			try {
				await e();
			} catch (e) {
				e instanceof E ? L({
					user: null,
					status: "guest"
				}) : L({ status: "offline" });
			}
		});
	}
	async function W(t, r) {
		let i = `{"schemaVersion":${note.schemaVersion},"payload":${t}}`;
		if (D(i) > 262144) return L({ status: "too-large" });
		O = performance.now(), L({ status: "syncing" }), e(note.schemaVersion, t).then((e) => update({
			sent: e
		}));
		let a = await H(`/api/saves/${n}`, {
			method: "PUT",
			body: i,
			keepalive: document.visibilityState === "hidden" && i.length < T,
			headers: {
				"Content-Type": "application/json",
				...r && { "If-Match": `"${r}"` }
			}
		});
		if (a.status === 409) return G((await a.json()).server);
		if (!a.ok) throw Error(`The API answered ${a.status}`);
		B((await a.json()).etag, t), L({ status: "synced" });
	}
	async function G(n) {
		if (N) return;
		let r = V();
		if (!n) return r === null ? L({ status: "synced" }) : W(r, null);
		if (n.schemaVersion > i) return L({ status: "newer" });
		if (r === null) return K(n);
		let a = await e(note.schemaVersion, r);
		if (N || V() !== r) return G(n);
		if (a === n.etag) return B(n.etag, r), L({ status: "synced" });
		if (a === z() && n.etag !== imported) return K(n);
		if (n.etag === z() || n.etag === note.sent || n.etag === imported) return W(r, n.etag);
		if (t.combines) return K(n), W(V(), n.etag);
		_ = n, L({ status: "conflict" }), n.etag !== note.deferred && $.conflict() && (F ??= x($));
	}
	function K(e) {
		if (function(e) {
			m.write(e.payload), update({
				savedAt: e.updatedAt,
				schemaVersion: e.schemaVersion
			}), B(e.etag, JSON.stringify(e.payload)), L({ status: "synced" });
		}(e), !j) {
			if (t.onCloudSave) return t.onCloudSave({
				payload: e.payload,
				schemaVersion: e.schemaVersion
			});
			M = !0, location.reload();
		}
	}
	let q = () => (clearTimeout(b), b = void 0, U(async () => {
		if (O = performance.now(), !g.user) {
			let e = await (await H("/auth/session")).json();
			if (!e.authenticated) return L({
				user: null,
				status: "guest"
			});
			L({
				user: e.user,
				status: "syncing"
			});
		}
		if (g.status === "conflict") return;
		let e = await H(`/api/saves/${n}`);
		await G(e.status === 204 ? null : await e.json());
	}));
	function J() {
		return clearTimeout(b), b = void 0, U(async () => {
			let e = V();
			if (g.user && g.status !== "conflict" && g.status !== "newer" && e !== null) {
				if (e === y && !imported) return L({ status: "synced" });
				await W(e, imported ?? z());
			}
		});
	}
	async function Y() {
		let e = m.read(), t = e === null ? null : s?.(e) ?? null;
		if (function(e, t) {
			let n = d(e);
			r(c(e), JSON.stringify({
				lastPlayedAt: Date.now(),
				sessions: (n?.sessions ?? 0) + 1,
				summary: t ?? n?.summary ?? null
			}));
		}(n, t), g.user) try {
			await H(`/api/stats/${n}`, {
				method: "POST",
				body: JSON.stringify({ summary: t }),
				keepalive: !0,
				headers: { "Content-Type": "application/json" }
			});
		} catch {}
	}
	let X = () => void q(), Z = () => {
		document.visibilityState === "visible" ? (g.user || g.status === "offline") && q() : (b && J(), k && Y(), k = !1);
	};
	addEventListener("online", X), addEventListener("visibilitychange", Z);
	let Q = (e, t, n) => ({
		detail: s?.(e).label ?? null,
		savedAt: t,
		bytes: D(n)
	}), $ = {
		get state() {
			return g;
		},
		subscribe(e) {
			return I.add(e), () => I.delete(e);
		},
		async getSession() {
			return await q(), g.user ? {
				authenticated: !0,
				user: g.user
			} : { authenticated: !1 };
		},
		signInUrl: (e = location.href) => `${o}${f}?return_to=${encodeURIComponent(e)}`,
		openSignIn: (e) => window.top.location.assign($.signInUrl(e)),
		async signOut() {
			b && await J();
			try {
				await H("/auth/logout", { method: "POST" });
			} catch {
				return !1;
			}
			return L({
				user: null,
				status: "guest"
			}), !0;
		},
		async loadSave() {
			j = !0, await Promise.race([q(), new Promise((e) => setTimeout(e, C))]), j = !1;
			let e = m.read();
			return e === null ? null : {
				payload: e,
				schemaVersion: note.schemaVersion
			};
		},
		save(e) {
			M || (m.write(e), $.changed());
		},
		changed() {
			k = !0, update({
				savedAt: Date.now(),
				schemaVersion: i
			}), g.status !== "guest" && g.status !== "conflict" && (b ??= setTimeout(() => void $.sync(), Math.max(0, O + w - performance.now())));
		},
		refreshLocal() {
			let local = V();
			if (F) {
				F.close();
				F = local === null ? void 0 : x($);
			}
			U(async () => {
				imported = g.user && local !== null ? await e(i, local) : null;
				let disk = l(p);
				if (imported && disk?.userId === g.user?.id && disk.etag === imported) {
					note = disk;
					y = local;
					imported = null;
				}
			});
		},
		sync: () => g.user && b ? J() : q(),
		conflict() {
			let e = V();
			return !_ || e === null ? null : {
				cloud: Q(_.payload, _.updatedAt, JSON.stringify(_.payload)),
				local: Q(JSON.parse(e), note.savedAt, e)
			};
		},
		resolveConflict: (e) => U(async () => {
			let t = V();
			_ && t !== null && (e === "cloud" ? K(_) : await W(t, _.etag));
		}),
		keepLocal() {
			_ && (update({
				deferred: _.etag
			}), F?.close(), F = void 0);
		},
		openConflict() {
			$.conflict() && (F ??= x($)).focus();
		},
		mountAccountBadge(e, t) {
			return P ??= q(), v($, e, t);
		},
		destroy() {
			N = !0, clearTimeout(b), F?.close(), I.clear(), removeEventListener("online", X), removeEventListener("visibilitychange", Z);
		}
	};
	return $;
}
export { S as API_BASE, O as createKslopClient, o as keyStorage, d as readLocalPlay };
