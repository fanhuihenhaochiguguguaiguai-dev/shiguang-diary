(function () {
  "use strict";

  const PAGE_SIZE = 24;
  const collator = new Intl.Collator("zh-CN", { numeric: true });
  const normalize = value => String(value ?? "").normalize("NFKC").toLocaleLowerCase("zh-CN");
  const dateKey = value => String(value || "").slice(0, 10);

  function terms(query) {
    return [...new Set(normalize(query).trim().split(/\s+/u).filter(Boolean))].slice(0, 16);
  }

  function fields(diary) {
    return [diary.title, diary.content, diary.date, diary.weather, diary.mood,
      diary.location, diary.notebook, ...(Array.isArray(diary.tags) ? diary.tags : [])];
  }

  function hasImages(diary) {
    return Boolean(diary.images?.length || diary.imageIds?.length || String(diary.contentHtml || "").includes("data-asset-id"));
  }

  function optionValues(diaries) {
    const unique = field => Array.from(new Set(diaries.map(field).filter(Boolean)));
    return {
      moods: unique(diary => diary.mood).sort(collator.compare),
      notebooks: unique(diary => diary.notebook || "生活日记").sort(collator.compare),
      months: unique(diary => dateKey(diary.date).slice(0, 7)).filter(value => /^\d{4}-\d{2}$/.test(value)).sort().reverse(),
    };
  }

  function run(diaries, options = {}) {
    const words = terms(options.query);
    const {
      mood = "", notebook = "", month = "", from = "", to = "", filter = "all", scope = "all", sort = "newest",
    } = options;
    const order = filter === "recent" ? "updated" : sort;
    const sorted = diaries.filter(diary => {
      const date = dateKey(diary.date);
      if ((scope === "favorite" || filter === "favorite") && !diary.isFavorite) return false;
      if ((scope === "pinned" || filter === "pinned") && !diary.isPinned) return false;
      if (filter === "images" && !hasImages(diary)) return false;
      if (mood && diary.mood !== mood) return false;
      if (notebook && (diary.notebook || "生活日记") !== notebook) return false;
      if (month && !date.startsWith(month)) return false;
      if ((from && (!date || date < from)) || (to && (!date || date > to))) return false;
      if (!words.length) return true;
      const text = normalize(fields(diary).join(" "));
      return words.every(word => text.includes(word));
    });
    function sortKey(diary) {
      const completed = diary.confirmedAt || diary.createdAt || diary.date || "";
      return String(order === "updated" ? diary.updatedAt || completed : completed);
    }
    sorted.sort((left, right) => {
      if (order === "newest" && Boolean(left.isPinned) !== Boolean(right.isPinned)) return left.isPinned ? -1 : 1;
      const comparison = sortKey(right).localeCompare(sortKey(left));
      return (order === "oldest" ? -comparison : comparison) ||
        String(left.id || "").localeCompare(String(right.id || ""));
    });
    return { rows: sorted, words };
  }

  function snippet(value, words, limit = 110) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    const normalized = normalize(text);
    const positions = words.map(word => normalized.indexOf(word)).filter(index => index >= 0);
    const match = positions.length ? Math.min(...positions) : 0;
    const start = match >= limit - 22 ? Math.max(0, match - 26) : 0;
    return (start ? "…" : "") + text.slice(start, start + limit) + (text.length > start + limit ? "…" : "");
  }

  window.DiarySearch = { PAGE_SIZE, normalize, optionValues, run, snippet };
})();
