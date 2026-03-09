/**
 * base64-app.js
 * Alpine.js SPA engine for base64tools.rbeverything.com
 *
 * Replaces the old base64-spa.js (which relied on Laravel-rendered HTML panels).
 * All tool configs are fetched as JSON from the rbeverything.com API.
 * All forms and responses are rendered client-side by Alpine.js.
 *
 * Architecture:
 *   GET  https://rbeverything.com/api/base64/tools           → tool catalogue
 *   POST https://rbeverything.com/api/base64/proxy/{slug}    → API proxy + logging
 */

// ─── Configuration ────────────────────────────────────────────────────────────
const RBE_API = "https://rbeverything.com/api/base64";

// ─── Binary-download slugs (streamed as file download, not JSON) ─────────────
const BINARY_SLUGS = ["file-decode", "image-decode", "bulk-csv-to-zip"];

// ─── Fetch with AbortController timeout ──────────────────────────────────────
function fetchWithTimeout(url, options = {}, timeoutMs = 30_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() =>
    clearTimeout(timer),
  );
}

// ─── Safe JSON parse ──────────────────────────────────────────────────────────
async function safeJson(res) {
  try {
    return await res.json();
  } catch (_) {
    const text = await res.text().catch(() => "");
    return { error: text || `HTTP ${res.status} (non-JSON response)` };
  }
}

// ─── Extract human-readable error from API response ──────────────────────────
function extractError(data, httpStatus) {
  if (data?.errors && typeof data.errors === "object") {
    return Object.values(data.errors).flat().join(" · ");
  }
  return data?.error || data?.message || `Request failed (HTTP ${httpStatus})`;
}

// ─── Alpine.js component ──────────────────────────────────────────────────────
function base64App() {
  return {
    // ── State ──────────────────────────────────────────────────────────
    tools: [],
    loading: true,
    loadError: null,
    activeTool: null,
    panelLoading: false,
    activeCategory: "all",

    // Form
    formData: {}, // text/select/hidden values
    formFiles: {}, // file inputs (File objects)

    // Submission
    submitting: false,
    submitLabel: "Submit",
    elapsedInterval: null,

    // Response
    result: null,
    submitError: null,
    downloadSuccess: false,
    downloadFilename: "",

    // ── Derived ────────────────────────────────────────────────────────
    get activeTools() {
      return this.tools.filter((t) => t.has_api_url);
    },

    get categories() {
      const cats = [
        ...new Set(this.tools.map((t) => t.category).filter(Boolean)),
      ];
      return cats.sort();
    },

    get groupedTools() {
      const map = new Map();
      for (const tool of this.tools) {
        const cat = tool.category || "other";
        if (!map.has(cat)) map.set(cat, []);
        map.get(cat).push(tool);
      }
      return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
    },

    get requestParams() {
      return (
        this.activeTool?.params?.filter((p) => p.direction === "request") ?? []
      );
    },

    get responseParams() {
      return (
        this.activeTool?.params?.filter((p) => p.direction === "response") ?? []
      );
    },

    // ── Init ───────────────────────────────────────────────────────────
    async init() {
      await this.loadTools();

      // Check URL hash for initial tool (e.g. index.html#text-encode)
      const hash = location.hash.replace("#", "");
      if (hash && this.tools.find((t) => t.slug === hash)) {
        await this.loadTool(hash, false);
      }

      // Feather icons (initial render)
      this.$nextTick(() => this.refreshIcons());

      // Mobile tab swipe
      this.$nextTick(() => this.bindMobileSwipe());
    },

    // ── Load tool catalogue ────────────────────────────────────────────
    async loadTools() {
      this.loading = true;
      this.loadError = null;
      try {
        const res = await fetchWithTimeout(
          `${RBE_API}/tools`,
          {
            headers: { Accept: "application/json" },
          },
          15_000,
        );
        const data = await safeJson(res);
        if (!res.ok) {
          this.loadError = extractError(data, res.status);
        } else {
          this.tools = data;
        }
      } catch (err) {
        this.loadError =
          err.name === "AbortError"
            ? "Could not reach the API (timeout). Please try again."
            : err.message;
      } finally {
        this.loading = false;
      }
    },

    // ── Load a tool (set as active) ────────────────────────────────────
    async loadTool(slug, pushHistory = true) {
      if (this.activeTool?.slug === slug) return;

      const tool = this.tools.find((t) => t.slug === slug);
      if (!tool) return;

      this.panelLoading = true;
      this.activeTool = null;
      this.result = null;
      this.submitError = null;
      this.downloadSuccess = false;
      this.formData = {};
      this.formFiles = {};

      // Pre-fill defaults
      for (const p of tool.params ?? []) {
        if (p.direction === "request" && p.default_value != null) {
          this.formData[p.field_key] = p.default_value;
        }
      }

      // Simulate a tiny panel-load delay for skeleton UX
      await new Promise((r) => setTimeout(r, 150));

      this.activeTool = tool;
      this.panelLoading = false;

      if (pushHistory) {
        history.pushState({ slug }, "", "#" + slug);
      }

      this.$nextTick(() => {
        this.refreshIcons();
        this.scrollMobileTabIntoView(slug);
      });
    },

    // ── Submit form ────────────────────────────────────────────────────
    async submitForm() {
      if (!this.activeTool || this.submitting) return;

      const slug = this.activeTool.slug;
      const isBinary = BINARY_SLUGS.includes(slug);

      this.submitting = true;
      this.result = null;
      this.submitError = null;
      this.downloadSuccess = false;
      this.submitLabel = "Working… 0s";

      const startTime = Date.now();
      this.elapsedInterval = setInterval(() => {
        const secs = Math.floor((Date.now() - startTime) / 1000);
        this.submitLabel = `Working… ${secs}s`;
      }, 1000);

      try {
        const body = this.buildFormData();

        if (isBinary) {
          await this.handleBinaryDownload(slug, body);
        } else {
          await this.handleJsonSubmit(slug, body);
        }
      } finally {
        clearInterval(this.elapsedInterval);
        this.submitting = false;
        this.submitLabel = "Submit";
        this.$nextTick(() => this.refreshIcons());
      }
    },

    // ── Build multipart FormData from Alpine state ─────────────────────
    buildFormData() {
      const fd = new FormData();
      for (const [key, val] of Object.entries(this.formData)) {
        if (val !== null && val !== undefined) fd.append(key, val);
      }
      for (const [key, file] of Object.entries(this.formFiles)) {
        if (file) fd.append(key, file);
      }
      return fd;
    },

    // ── JSON submit (text tools) ───────────────────────────────────────
    async handleJsonSubmit(slug, body) {
      try {
        const res = await fetchWithTimeout(
          `${RBE_API}/proxy/${slug}`,
          { method: "POST", body, headers: { Accept: "application/json" } },
          60_000,
        );
        const data = await safeJson(res);

        if (!res.ok) {
          this.submitError = extractError(data, res.status);
          return;
        }

        this.result = data.result ?? data;
      } catch (err) {
        this.submitError =
          err.name === "AbortError"
            ? "Request timed out (60 s). The API may be unavailable."
            : err.message;
      }
    },

    // ── Binary/file download ───────────────────────────────────────────
    async handleBinaryDownload(slug, body) {
      this.submitLabel = "Downloading…";
      try {
        const res = await fetchWithTimeout(
          `${RBE_API}/proxy/${slug}`,
          { method: "POST", body, headers: { Accept: "*/*" } },
          60_000,
        );

        if (!res.ok) {
          const data = await safeJson(res);
          this.submitError = extractError(data, res.status);
          return;
        }

        const blob = await res.blob();
        const disposition = res.headers.get("Content-Disposition") ?? "";
        const match = disposition.match(/filename="?([^";]+)"?/i);
        const filename = match ? match[1] : "download";

        const url = URL.createObjectURL(blob);
        const a = Object.assign(document.createElement("a"), {
          href: url,
          download: filename,
          style: "display:none",
        });
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);

        this.downloadSuccess = true;
        this.downloadFilename = filename;
      } catch (err) {
        this.submitError =
          err.name === "AbortError"
            ? "Download timed out (60 s)."
            : err.message;
      }
    },

    // ── Result helpers ─────────────────────────────────────────────────
    getResultValue(fieldKey) {
      if (!this.result) return null;
      // Support nested paths (e.g. "data.encoded")
      return fieldKey.split(".").reduce((obj, k) => obj?.[k], this.result);
    },

    formatValue(fieldKey, fieldType) {
      const val = this.getResultValue(fieldKey);
      if (val === null || val === undefined) return "";
      if (fieldType === "json" && typeof val !== "string") {
        return JSON.stringify(val, null, 2);
      }
      return typeof val === "string" ? val : JSON.stringify(val);
    },

    imgSrc(fieldKey) {
      const val = this.getResultValue(fieldKey);
      if (!val) return "";
      return String(val).startsWith("data:")
        ? val
        : `data:image/png;base64,${val}`;
    },

    copyValue(fieldKey, btn) {
      const text = this.formatValue(fieldKey, "string");
      navigator.clipboard.writeText(text).then(() => {
        const original = btn.textContent;
        btn.textContent = "Copied!";
        setTimeout(() => (btn.textContent = original), 1500);
      });
    },

    // ── Category filter ────────────────────────────────────────────────
    setCategory(cat) {
      this.activeCategory = cat;
    },

    // ── Utilities ──────────────────────────────────────────────────────
    capitalize(str) {
      if (!str) return "";
      return str.charAt(0).toUpperCase() + str.slice(1);
    },

    refreshIcons() {
      if (window.feather) feather.replace();
    },

    scrollMobileTabIntoView(slug) {
      const tab = document.querySelector(
        `[data-spa-item="${slug}"].spa-mobile-tab`,
      );
      if (tab)
        tab.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
          inline: "center",
        });
    },

    // ── Mobile tab drag-to-scroll ──────────────────────────────────────
    bindMobileSwipe() {
      const slider = document.getElementById("spa-mobile-tabs");
      if (!slider) return;

      let isDown = false,
        startX = 0,
        scrollLeft = 0;
      window._isDraggingTab = false;

      slider.addEventListener("mousedown", (e) => {
        isDown = true;
        window._isDraggingTab = false;
        startX = e.pageX - slider.offsetLeft;
        scrollLeft = slider.scrollLeft;
        slider.classList.add("active");
      });
      slider.addEventListener("mouseleave", () => {
        isDown = false;
        slider.classList.remove("active");
        setTimeout(() => (window._isDraggingTab = false), 50);
      });
      slider.addEventListener("mouseup", () => {
        isDown = false;
        slider.classList.remove("active");
        setTimeout(() => (window._isDraggingTab = false), 50);
      });
      slider.addEventListener("mousemove", (e) => {
        if (!isDown) return;
        e.preventDefault();
        const walk = (e.pageX - slider.offsetLeft - startX) * 2;
        if (Math.abs(walk) > 5) window._isDraggingTab = true;
        slider.scrollLeft = scrollLeft - walk;
      });
    },
  };
}

// ─── Back/Forward navigation ─────────────────────────────────────────────────
window.addEventListener("popstate", async (e) => {
  const slug = e.state?.slug ?? location.hash.replace("#", "");
  if (!slug) return;

  // Get the Alpine component instance
  const root = document.querySelector("[x-data]");
  if (root && root._x_dataStack) {
    const comp = root._x_dataStack[0];
    if (comp?.loadTool) await comp.loadTool(slug, false);
  }
});
