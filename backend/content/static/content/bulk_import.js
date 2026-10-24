/* 批量导入三步式交互：上传 → 预览 → 结果。原生 JS，无构建链依赖。 */
(function () {
    "use strict";

    var root = document.getElementById("content-main");
    if (!root || !root.classList.contains("bulk-import")) {
        return;
    }

    var PREVIEW_URL = root.getAttribute("data-preview-url") || "";
    var IMPORT_URL = root.getAttribute("data-import-url") || "";
    var CHANGELIST_URL = root.getAttribute("data-changelist-url") || "/admin/content/article/";

    var DOC_EXTS = [".md", ".markdown", ".txt", ".docx", ".pdf"];
    var IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".gif", ".webp"];
    var ALLOWED_EXTS = DOC_EXTS.concat(IMAGE_EXTS);

    var CATEGORIES = [
        { value: "notes", label: "笔记" },
        { value: "project", label: "项目" },
        { value: "portfolio", label: "作品集" },
        { value: "work", label: "工作" },
        { value: "ai", label: "AI探索" },
        { value: "english", label: "英语" },
        { value: "life", label: "生活" },
        { value: "resume", label: "简历" }
    ];
    var CATEGORY_VALUES = CATEGORIES.map(function (item) {
        return item.value;
    });

    var ACTION_LABELS = {
        created: "✓ 已导入",
        overwritten: "✓ 已覆盖",
        skipped: "— 已跳过",
        failed: "✗ 失败"
    };

    var errorBox = document.getElementById("bi-error");
    var uploadStep = document.getElementById("bi-step-upload");
    var previewStep = document.getElementById("bi-step-preview");
    var resultStep = document.getElementById("bi-step-result");
    var dropzone = document.getElementById("bi-dropzone");
    var fileInput = document.getElementById("bi-file-input");
    var selection = document.getElementById("bi-selection");
    var previewButton = document.getElementById("bi-preview-btn");
    var hints = document.getElementById("bi-hints");
    var hintImages = document.getElementById("bi-hint-images");
    var hintDuplicates = document.getElementById("bi-hint-duplicates");
    var previewBody = document.getElementById("bi-preview-body");
    var bulkCategory = document.getElementById("bi-bulk-category");
    var overwrite = document.getElementById("bi-overwrite");
    var markReviewed = document.getElementById("bi-mark-reviewed");
    var importButton = document.getElementById("bi-import-btn");
    var resultSummary = document.getElementById("bi-result-summary");
    var resultBody = document.getElementById("bi-result-body");
    var restartButton = document.getElementById("bi-restart-btn");

    if (!errorBox || !uploadStep || !previewStep || !resultStep || !dropzone || !fileInput) {
        return;
    }

    var state = { files: [], items: [] };

    /* ---------- 通用工具 ---------- */

    function extOf(name) {
        var text = String(name || "");
        var index = text.lastIndexOf(".");
        return index < 0 ? "" : text.slice(index).toLowerCase();
    }

    function isDocEntry(entry) {
        return DOC_EXTS.indexOf(extOf(entry.name)) !== -1;
    }

    function isAllowedName(name) {
        return ALLOWED_EXTS.indexOf(extOf(name)) !== -1;
    }

    function showError(message) {
        errorBox.textContent = message || "操作失败，请重试。";
        errorBox.hidden = false;
    }

    function clearError() {
        errorBox.textContent = "";
        errorBox.hidden = true;
    }

    function getCsrfToken() {
        var field = root.querySelector('input[name="csrfmiddlewaretoken"]');
        if (field && field.value) {
            return field.value;
        }
        var match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
        return match ? decodeURIComponent(match[1]) : "";
    }

    function setBusy(button, busyLabel, busy) {
        if (!button) {
            return;
        }
        if (busy) {
            button.setAttribute("data-idle-label", button.textContent);
            button.textContent = busyLabel;
            button.disabled = true;
        } else {
            var idle = button.getAttribute("data-idle-label");
            if (idle) {
                button.textContent = idle;
            }
            button.disabled = false;
        }
    }

    /* ---------- 上传区 ---------- */

    function updateSelection() {
        var docCount = state.files.filter(isDocEntry).length;
        var imageCount = state.files.length - docCount;
        selection.hidden = state.files.length === 0;
        selection.textContent =
            "已选 " + state.files.length + " 个文件（" +
            docCount + " 篇文档、" + imageCount + " 张图片）";
        previewButton.hidden = state.files.length === 0;
    }

    function invalidatePreview() {
        if (previewStep.hidden) {
            return;
        }
        previewStep.hidden = true;
        previewBody.textContent = "";
        hints.hidden = true;
        hintImages.hidden = true;
        hintDuplicates.hidden = true;
        state.items = [];
    }

    function addFiles(fileList) {
        if (!fileList || !fileList.length) {
            return;
        }
        if (!resultStep.hidden) {
            resetPage();
        }
        invalidatePreview();

        var skipped = [];
        Array.prototype.forEach.call(fileList, function (file) {
            var name = file.name || "未命名文件";
            if (!isAllowedName(name)) {
                skipped.push(name);
                return;
            }
            var key = name + "|" + file.size + "|" + file.lastModified;
            var duplicated = state.files.some(function (entry) {
                return entry.key === key;
            });
            if (duplicated) {
                return;
            }
            state.files.push({ key: key, file: file, name: name });
        });

        updateSelection();
        if (skipped.length) {
            showError("已忽略不支持的文件：" + skipped.join("、"));
        } else {
            clearError();
        }
    }

    fileInput.addEventListener("change", function () {
        addFiles(fileInput.files);
        // 允许再次选择同一个文件（去重交给 state.files）。
        fileInput.value = "";
    });

    dropzone.addEventListener("click", function (event) {
        if (event.target === fileInput) {
            return;
        }
        fileInput.click();
    });

    dropzone.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            fileInput.click();
        }
    });

    // 整页都是拖拽区；dragover 必须 preventDefault，否则浏览器会直接打开文件。
    document.addEventListener("dragover", function (event) {
        event.preventDefault();
        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = "copy";
        }
    });

    dropzone.addEventListener("dragover", function (event) {
        event.preventDefault();
        dropzone.classList.add("bi-dropzone-active");
    });

    dropzone.addEventListener("dragleave", function (event) {
        if (!dropzone.contains(event.relatedTarget)) {
            dropzone.classList.remove("bi-dropzone-active");
        }
    });

    document.addEventListener("drop", function (event) {
        event.preventDefault();
        dropzone.classList.remove("bi-dropzone-active");
        if (event.dataTransfer) {
            addFiles(event.dataTransfer.files);
        }
    });

    /* ---------- 请求 ---------- */

    function describeError(payload, status) {
        if (payload) {
            if (typeof payload.detail === "string" && payload.detail) {
                return payload.detail;
            }
            if (Array.isArray(payload.detail) && payload.detail.length) {
                var messages = payload.detail.map(function (item) {
                    if (item && typeof item === "object") {
                        var location = Array.isArray(item.loc) ? item.loc.join(".") : "";
                        return (location ? location + "：" : "") +
                            (item.msg || JSON.stringify(item));
                    }
                    return String(item);
                }).filter(Boolean);
                if (messages.length) {
                    return messages.join("；");
                }
            }
            if (typeof payload.message === "string" && payload.message) {
                return payload.message;
            }
            if (typeof payload.code === "string" && payload.code) {
                return payload.code;
            }
        }
        return "请求失败（HTTP " + status + "）";
    }

    function requestJson(url, formData) {
        return fetch(url, {
            method: "POST",
            body: formData,
            credentials: "same-origin",
            headers: { "X-CSRFToken": getCsrfToken() }
        }).then(function (response) {
            return response.text().then(function (text) {
                var payload = null;
                if (text) {
                    try {
                        payload = JSON.parse(text);
                    } catch (parseError) {
                        payload = null;
                    }
                }
                if (!response.ok) {
                    throw new Error(describeError(payload, response.status));
                }
                return payload || {};
            });
        });
    }

    function buildFormData(fieldName, extra) {
        var data = new FormData();
        state.files.forEach(function (entry) {
            data.append(fieldName, entry.file, entry.name);
        });
        Object.keys(extra || {}).forEach(function (key) {
            data.append(key, extra[key]);
        });
        return data;
    }

    // 设计文档写作 files[] 表示"重复的同名 multipart 字段"；
    // Django/Ninja 按字段名 files 读取（files: list[UploadedFile]）。
    function submitFiles(url, extra) {
        return requestJson(url, buildFormData("files", extra));
    }

    /* ---------- 预览 ---------- */

    function runPreview() {
        if (!state.files.length) {
            showError("请先选择文件。");
            return;
        }
        if (!state.files.some(isDocEntry)) {
            showError("请至少选择一篇文档（.md / .txt / .docx / .pdf）。");
            return;
        }
        clearError();
        invalidatePreview();
        setBusy(previewButton, "解析中…", true);

        submitFiles(PREVIEW_URL, {}).then(function (payload) {
            renderPreview(payload);
        }).catch(function (error) {
            showError(error.message);
        }).then(function () {
            setBusy(previewButton, "解析中…", false);
        });
    }

    function makeCell(text, className) {
        var cell = document.createElement("td");
        if (className) {
            cell.className = className;
        }
        cell.textContent = text;
        return cell;
    }

    function appendUnique(bag, names) {
        (names || []).forEach(function (name) {
            bag[name] = true;
        });
    }

    function namesOf(bag) {
        return Object.keys(bag);
    }

    function renderHints(items) {
        var matched = {};
        var missing = {};
        var ambiguous = {};
        items.forEach(function (item) {
            var images = item.images || {};
            appendUnique(matched, images.matched);
            appendUnique(missing, images.missing);
            appendUnique(ambiguous, images.ambiguous);
        });

        var matchedNames = namesOf(matched);
        var missingNames = namesOf(missing);
        var ambiguousNames = namesOf(ambiguous);
        var parts = [];
        if (matchedNames.length) {
            parts.push(matchedNames.length + " 张已匹配");
        }
        if (missingNames.length) {
            parts.push(missingNames.length + " 张未匹配（" + missingNames.join("、") + "）");
        }
        if (ambiguousNames.length) {
            parts.push(ambiguousNames.length + " 张同名冲突（" + ambiguousNames.join("、") + "）");
        }
        hintImages.textContent = parts.length ? "图片配对：" + parts.join(" · ") : "";
        hintImages.hidden = parts.length === 0;
        hintImages.className = "bi-hint" +
            (missingNames.length || ambiguousNames.length ? " bi-hint-warn" : "");

        var duplicates = items.filter(function (item) {
            return item.duplicate;
        });
        if (duplicates.length) {
            var details = duplicates.map(function (item) {
                var existing = item.duplicate_of || item.title || "";
                return item.name + " → 已存在同名文章「" + existing + "」";
            });
            hintDuplicates.textContent = duplicates.length + " 篇存在重复：" + details.join("；");
        } else {
            hintDuplicates.textContent = "";
        }
        hintDuplicates.hidden = duplicates.length === 0;

        hints.hidden = hintImages.hidden && hintDuplicates.hidden;
    }

    function categoryHintText(item) {
        if (item.category_source === "mapped" && item.front_matter_category) {
            return "知识库分类「" + item.front_matter_category + "」→ 已归类";
        }
        if (item.category_source === "default") {
            return "未识别分类，默认归为笔记";
        }
        return "";
    }

    function buildPreviewRow(item, index) {
        var row = document.createElement("tr");
        row.setAttribute("data-index", String(index));
        row.setAttribute("data-duplicate", item.duplicate ? "1" : "0");

        row.appendChild(makeCell(item.name || "未命名文件", "bi-name"));

        var titleCell = document.createElement("td");
        var titleInput = document.createElement("input");
        titleInput.type = "text";
        titleInput.className = "bi-title-input";
        titleInput.value = item.title || "";
        titleInput.setAttribute("aria-label", "「" + (item.name || "未命名文件") + "」的识别标题");
        titleCell.appendChild(titleInput);
        if (item.note) {
            var noteHint = document.createElement("p");
            noteHint.className = "bi-category-hint";
            noteHint.textContent = item.note;
            titleCell.appendChild(noteHint);
        }
        row.appendChild(titleCell);

        var categoryCell = document.createElement("td");
        var categorySelect = document.createElement("select");
        categorySelect.className = "bi-category-select";
        categorySelect.setAttribute("aria-label", "「" + (item.name || "未命名文件") + "」的分类");
        CATEGORIES.forEach(function (option) {
            var element = document.createElement("option");
            element.value = option.value;
            element.textContent = option.label;
            categorySelect.appendChild(element);
        });
        categorySelect.value = CATEGORY_VALUES.indexOf(item.category) === -1
            ? "notes"
            : item.category;
        categoryCell.appendChild(categorySelect);

        var hintText = categoryHintText(item);
        if (hintText) {
            var hint = document.createElement("p");
            hint.className = "bi-category-hint";
            hint.textContent = hintText;
            categoryCell.appendChild(hint);
        }
        row.appendChild(categoryCell);

        row.appendChild(makeCell(
            item.word_count === null || item.word_count === undefined
                ? "—"
                : String(item.word_count)
        ));

        var images = item.images || {};
        var matched = (images.matched || []).length;
        var missing = (images.missing || []).length;
        var ambiguous = (images.ambiguous || []).length;
        var imageParts = [];
        if (matched) {
            imageParts.push(matched + " 张已匹配");
        }
        if (missing) {
            imageParts.push(missing + " 张缺图");
        }
        if (ambiguous) {
            imageParts.push(ambiguous + " 张冲突");
        }
        var imageCell = makeCell(imageParts.length ? imageParts.join(" / ") : "—");
        var imageNotes = [];
        if ((images.missing || []).length) {
            imageNotes.push("缺图：" + images.missing.join("、"));
        }
        if ((images.ambiguous || []).length) {
            imageNotes.push("同名冲突：" + images.ambiguous.join("、"));
        }
        if (imageNotes.length) {
            imageCell.title = imageNotes.join("；");
        }
        row.appendChild(imageCell);

        var statusCell = document.createElement("td");
        statusCell.className = "bi-status-cell";
        if (item.error) {
            statusCell.textContent = "解析失败";
            statusCell.classList.add("bi-status-error");
            statusCell.title = item.error;
        } else if (item.duplicate) {
            statusCell.textContent = overwrite.checked ? "将覆盖" : "重复·跳过";
            statusCell.classList.add(overwrite.checked ? "bi-status-overwrite" : "bi-status-dup");
        } else {
            statusCell.textContent = "新增";
            statusCell.classList.add("bi-status-new");
        }
        row.appendChild(statusCell);

        return row;
    }

    function renderPreview(payload) {
        state.items = Array.isArray(payload.items) ? payload.items : [];
        previewBody.textContent = "";
        state.items.forEach(function (item, index) {
            previewBody.appendChild(buildPreviewRow(item, index));
        });
        renderHints(state.items);
        resultStep.hidden = true;
        previewStep.hidden = false;
        previewStep.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    function updateDuplicateStatuses() {
        var rows = previewBody.querySelectorAll('tr[data-duplicate="1"]');
        Array.prototype.forEach.call(rows, function (row) {
            var statusCell = row.querySelector(".bi-status-cell");
            if (!statusCell || statusCell.classList.contains("bi-status-error")) {
                return;
            }
            if (overwrite.checked) {
                statusCell.textContent = "将覆盖";
                statusCell.classList.add("bi-status-overwrite");
                statusCell.classList.remove("bi-status-dup");
            } else {
                statusCell.textContent = "重复·跳过";
                statusCell.classList.add("bi-status-dup");
                statusCell.classList.remove("bi-status-overwrite");
            }
        });
    }

    overwrite.addEventListener("change", updateDuplicateStatuses);

    bulkCategory.addEventListener("change", function () {
        if (!bulkCategory.value) {
            return;
        }
        var selects = previewBody.querySelectorAll(".bi-category-select");
        Array.prototype.forEach.call(selects, function (select) {
            select.value = bulkCategory.value;
        });
    });

    /* ---------- 导入 ---------- */

    function collectFormValues() {
        var categories = {};
        var titles = {};
        var rows = previewBody.querySelectorAll("tr");
        Array.prototype.forEach.call(rows, function (row) {
            var index = parseInt(row.getAttribute("data-index"), 10);
            var item = state.items[index];
            if (!item) {
                return;
            }
            // 解析失败的行不回传分类：否则前端默认值会盖掉后端的 front matter 校验，
            // 出现"预览标失败、导入却成功"的不一致。
            if (item.error) {
                return;
            }
            var select = row.querySelector(".bi-category-select");
            if (select && select.value) {
                categories[item.name] = select.value;
            }
            var input = row.querySelector(".bi-title-input");
            var original = item.title || "";
            var value = input ? input.value.trim() : original;
            if (value && value !== original) {
                // 契约未定义标题覆盖字段；这里按 titles JSON 一并提交，后端不支持时会被忽略。
                titles[item.name] = value;
            }
        });
        return { categories: categories, titles: titles };
    }

    function runImport() {
        if (!state.items.length) {
            showError("没有可导入的内容，请先解析预览。");
            return;
        }
        clearError();
        var values = collectFormValues();
        var extra = {
            overwrite: overwrite.checked ? "true" : "false",
            mark_reviewed: markReviewed.checked ? "true" : "false",
            categories: JSON.stringify(values.categories)
        };
        if (Object.keys(values.titles).length) {
            extra.titles = JSON.stringify(values.titles);
        }

        setBusy(importButton, "导入中…", true);
        submitFiles(IMPORT_URL, extra).then(function (payload) {
            renderResult(payload);
        }).catch(function (error) {
            showError(error.message);
        }).then(function () {
            setBusy(importButton, "导入中…", false);
        });
    }

    function editUrl(articleId) {
        var base = CHANGELIST_URL;
        if (base.charAt(base.length - 1) !== "/") {
            base += "/";
        }
        return base + encodeURIComponent(articleId) + "/change/";
    }

    function buildResultRow(result) {
        var action = result.action ||
            (result.ok ? "created" : "failed");
        var row = document.createElement("tr");

        row.appendChild(makeCell(result.name || "未命名文件", "bi-name"));

        var actionCell = makeCell(
            ACTION_LABELS[action] || action,
            "bi-action bi-action-" + action
        );
        row.appendChild(actionCell);

        row.appendChild(makeCell(result.title || "—"));

        var errorCell = makeCell(result.error || "—");
        if (result.error) {
            errorCell.className = "bi-cell-error";
        }
        row.appendChild(errorCell);

        row.appendChild(makeCell(result.note || "—", "bi-cell-note"));

        var linkCell = document.createElement("td");
        if (result.article_id) {
            var link = document.createElement("a");
            link.href = editUrl(result.article_id);
            link.textContent = "去编辑";
            linkCell.appendChild(link);
        } else {
            linkCell.textContent = "—";
        }
        row.appendChild(linkCell);

        return row;
    }

    function renderResult(payload) {
        var results = Array.isArray(payload.results) ? payload.results : [];
        var counts = { created: 0, overwritten: 0, skipped: 0, failed: 0 };
        results.forEach(function (result) {
            var action = result.action || (result.ok ? "created" : "failed");
            counts[action] = (counts[action] || 0) + 1;
        });

        resultSummary.textContent =
            "导入 " + (counts.created + counts.overwritten) + " 篇 · " +
            "跳过 " + counts.skipped + " 篇 · " +
            "失败 " + counts.failed + " 篇";

        resultBody.textContent = "";
        results.forEach(function (result) {
            resultBody.appendChild(buildResultRow(result));
        });

        uploadStep.hidden = true;
        previewStep.hidden = true;
        resultStep.hidden = false;
        resultStep.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    /* ---------- 重置 ---------- */

    function resetPage() {
        state.files = [];
        state.items = [];
        fileInput.value = "";
        previewBody.textContent = "";
        resultBody.textContent = "";
        resultSummary.textContent = "";
        hints.hidden = true;
        hintImages.hidden = true;
        hintImages.textContent = "";
        hintDuplicates.hidden = true;
        hintDuplicates.textContent = "";
        bulkCategory.value = "";
        overwrite.checked = false;
        markReviewed.checked = false;
        uploadStep.hidden = false;
        previewStep.hidden = true;
        resultStep.hidden = true;
        clearError();
        updateSelection();
        uploadStep.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    /* ---------- 绑定 ---------- */

    previewButton.addEventListener("click", runPreview);
    importButton.addEventListener("click", runImport);
    restartButton.addEventListener("click", resetPage);

    updateSelection();
})();
