package com.datn.questionbank.service;

import com.datn.questionbank.dto.ImportDto.*;
import static com.datn.questionbank.dto.ImportDto.AI_MAX_MATERIAL;
import static com.datn.questionbank.dto.ImportDto.AI_MAX_QUESTIONS;
import com.datn.questionbank.dto.QuestionDto.*;
import com.datn.questionbank.entity.*;
import com.datn.questionbank.entity.Question.*;
import com.datn.questionbank.entity.QuestionImportJob.Status;
import com.datn.questionbank.repository.*;
import com.datn.questionbank.security.*;
import com.datn.questionbank.service.ai.AiDrafts;
import com.datn.questionbank.service.ai.AiQuestionGenerator;
import com.datn.questionbank.service.ai.AiGenerationCache;
import com.datn.questionbank.service.ai.HuggingFaceDatasetClient;
import com.datn.questionbank.service.ai.KnowledgeRetriever;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.task.TaskExecutor;
import org.springframework.data.domain.*;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.*;

/**
 * Staged document import: Upload → Extract → Parse (async) → Review/Edit → Validate → Import as Personal DRAFT.
 * AI generation uses the same lane: Request → Generate (async) → Review/Edit → Validate → Import as AI_GENERATED DRAFT.
 */
@Service @RequiredArgsConstructor
@Transactional(readOnly = true)
public class QuestionImportService {
    public static final long MAX_BYTES = 20L * 1024 * 1024;
    private final QuestionImportJobRepository jobs;
    private final QuestionImportItemRepository items;
    private final CategoryRepository categories;
    private final DocumentExtractor extractor;
    private final com.datn.questionbank.service.ai.WebMaterialFetcher web;
    private final QuestionService questions;
    private final BankRegistry banks;
    private final QuestionPolicy policy;
    private final ObjectMapper json;
    private final NamedParameterJdbcTemplate jdbc;
    private final TaskExecutor executor;
    private final TransactionTemplate tx;
    private final AiQuestionGenerator ai;
    private final AiGenerationCache aiCache;
    private final HuggingFaceDatasetClient huggingFace;
    private final KnowledgeRetriever knowledge;
    private final com.datn.questionbank.service.ai.AiKeyCheck keyCheck;
    /** Bank context sent to the AI: at most this many of the actor's own questions in the category. */
    static final int AI_EXAMPLES = 15;
    /** Duplicate check scope: at most this many of the actor's own questions in the category. */
    static final int AI_DUPLICATE_SCOPE = 2000;
    static final int AI_BATCH_SIZE = 5;

    @Transactional
    public ImportJobResponse upload(MultipartFile file, UUID categoryId, DifficultyLevel defaultDifficulty, QuestionActor actor) {
        policy.requireAuthor(actor);
        if (file == null || file.isEmpty()) throw bad("Tệp rỗng");
        if (file.getSize() > MAX_BYTES) throw bad("Tệp vượt giới hạn 20MB");
        byte[] bytes;
        try { bytes = file.getBytes(); } catch (IOException e) { throw bad("Không đọc được tệp"); }
        String name = fileName(file.getOriginalFilename());
        var kind = DocumentExtractor.detect(bytes, name);
        if (kind == null) throw bad("Chỉ hỗ trợ Excel (.xlsx), CSV, Word (.docx), PDF, PNG, JPG");
        if (categoryId != null && !categories.existsById(categoryId)) throw bad("Danh mục không tồn tại");
        var now = LocalDateTime.now();
        var job = jobs.saveAndFlush(QuestionImportJob.builder().ownerUserId(actor.userId()).fileName(name).fileKind(kind)
                .fileSize(bytes.length).status(Status.PROCESSING).warnings("[]").categoryId(categoryId)
                .defaultDifficulty(defaultDifficulty == null ? DifficultyLevel.MEDIUM : defaultDifficulty)
                .createdAt(now).updatedAt(now).build());
        event(job.getId(), null, actor.userId(), "UPLOADED", Map.of("fileName", name, "fileKind", kind, "fileSize", bytes.length));
        UUID id = job.getId(), owner = actor.userId();
        // Extraction (OCR can take minutes) runs after commit so the job row is visible to pollers.
        if (TransactionSynchronizationManager.isSynchronizationActive())
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { executor.execute(() -> process(id, bytes, owner)); }
            });
        return response(job);
    }

    /**
     * AI material from a file (Word, PDF, image via OCR): the text only, nothing stored. The teacher sees and can edit
     * it before generating, so OCR mistakes are visible. Long text is cut at the AI material limit.
     */
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.SUPPORTS)
    public MaterialText material(MultipartFile file, QuestionActor actor) {
        policy.requireAuthor(actor);
        if (file == null || file.isEmpty()) throw bad("Tệp rỗng");
        if (file.getSize() > MAX_BYTES) throw bad("Tệp vượt giới hạn 20MB");
        byte[] bytes;
        try { bytes = file.getBytes(); } catch (IOException e) { throw bad("Không đọc được tệp"); }
        String name = fileName(file.getOriginalFilename());
        var kind = DocumentExtractor.detect(bytes, name);
        if (kind == null || kind == QuestionImportJob.FileKind.XLSX || kind == QuestionImportJob.FileKind.CSV)
            throw bad("Tài liệu cho AI nhận Word (.docx), PDF, PNG hoặc JPG");
        DocumentExtractor.Extraction ex;
        try { ex = extractor.extract(bytes, kind); }
        catch (DocumentExtractor.ExtractionException e) { throw bad(e.getMessage()); }
        var text = new StringBuilder();
        for (var line : ex.lines()) { if (text.length() > 0) text.append('\n'); text.append(line.text()); }
        String full = text.toString().replaceAll("\n{3,}", "\n\n").strip();
        boolean truncated = full.length() > AI_MAX_MATERIAL;
        return new MaterialText(name, truncated ? full.substring(0, AI_MAX_MATERIAL) : full, ex.pageCount(), ex.ocrPageCount(), truncated, ex.warnings());
    }

    /** Readable text of a public web page or online PDF, used as AI material (not stored). */
    public MaterialText materialFromUrl(String url, QuestionActor actor) {
        policy.requireAuthor(actor);
        com.datn.questionbank.service.ai.WebMaterialFetcher.Fetched page;
        try { page = web.fetch(url); }
        catch (com.datn.questionbank.service.ai.WebMaterialFetcher.FetchException e) { throw bad(e.getMessage()); }
        String full; int pages = 1, ocr = 0; var warnings = new java.util.ArrayList<String>();
        if (page.text() == null) { // PDF: the same extractor as uploaded files
            DocumentExtractor.Extraction ex;
            try { ex = extractor.extract(page.body(), QuestionImportJob.FileKind.PDF); }
            catch (DocumentExtractor.ExtractionException e) { throw bad(e.getMessage()); }
            var text = new StringBuilder();
            for (var line : ex.lines()) { if (text.length() > 0) text.append('\n'); text.append(line.text()); }
            full = text.toString(); pages = ex.pageCount(); ocr = ex.ocrPageCount(); warnings.addAll(ex.warnings());
        } else full = page.text();
        full = full.replaceAll("\n{3,}", "\n\n").strip();
        if (full.length() < 80) throw bad("Trang gần như không có nội dung chữ (có thể cần đăng nhập hoặc nội dung tải bằng JavaScript)");
        boolean truncated = full.length() > AI_MAX_MATERIAL;
        if (truncated) warnings.add("Trang dài, chỉ dùng phần đầu làm tài liệu");
        warnings.add("Nguồn: " + page.url());
        return new MaterialText(page.title(), truncated ? full.substring(0, AI_MAX_MATERIAL) : full, pages, ocr, truncated, warnings);
    }

    /** Extract outside any transaction, then persist the parsed items atomically. */
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.SUPPORTS)
    public void process(UUID jobId, byte[] bytes, UUID actor) {
        var job = jobs.findById(jobId).orElseThrow();
        if (job.getFileKind() == QuestionImportJob.FileKind.XLSX || job.getFileKind() == QuestionImportJob.FileKind.CSV) {
            List<ImportParser.Parsed> rows;
            try { rows = SheetImport.parse(bytes, job.getFileKind() == QuestionImportJob.FileKind.CSV, job.getDefaultDifficulty()); }
            catch (DocumentExtractor.ExtractionException e) { finish(jobId, actor, e.getMessage(), null); return; }
            catch (RuntimeException e) { finish(jobId, actor, "Không đọc được bảng tính", null); return; }
            finishRows(jobId, actor, rows);
            return;
        }
        DocumentExtractor.Extraction extraction;
        try { extraction = extractor.extract(bytes, job.getFileKind()); }
        catch (DocumentExtractor.ExtractionException e) { finish(jobId, actor, e.getMessage(), null); return; }
        catch (RuntimeException e) { finish(jobId, actor, "Không xử lý được tài liệu", null); return; }
        finish(jobId, actor, null, extraction);
    }

    private void finish(UUID jobId, UUID actor, String failure, DocumentExtractor.Extraction extraction) {
        tx.executeWithoutResult(status -> {
            var job = jobs.findByIdForUpdate(jobId).orElseThrow();
            if (job.getStatus() != Status.PROCESSING) return;
            String reason = failure;
            List<ImportParser.Parsed> parsed = List.of();
            if (extraction != null) {
                job.setPageCount(extraction.pageCount()); job.setOcrPageCount(extraction.ocrPageCount());
                job.setWarnings(write(extraction.warnings()));
                parsed = ImportParser.parse(extraction.lines(), job.getDefaultDifficulty());
                if (extraction.lines().isEmpty()) reason = "Không tìm thấy chữ trong tài liệu";
                else if (parsed.isEmpty()) reason = "Không nhận diện được câu hỏi theo mẫu \"Câu N: … / A. … / Đáp án: …\"";
            }
            job.setUpdatedAt(LocalDateTime.now());
            if (reason != null) {
                job.setStatus(Status.FAILED); job.setFailureReason(reason);
                event(jobId, null, actor, "FAILED", Map.of("reason", reason));
                return;
            }
            stage(job, parsed);
            job.setStatus(Status.READY);
            event(jobId, null, actor, "EXTRACTED", Map.of("items", parsed.size(), "pages", extraction.pageCount(), "ocrPages", extraction.ocrPageCount()));
        });
    }

    /** Spreadsheet rows are already structured: stage them directly (no OCR, no text splitting). */
    private void finishRows(UUID jobId, UUID actor, List<ImportParser.Parsed> parsed) {
        tx.executeWithoutResult(status -> {
            var job = jobs.findByIdForUpdate(jobId).orElseThrow();
            if (job.getStatus() != Status.PROCESSING) return;
            job.setPageCount(1); job.setOcrPageCount(0); job.setWarnings("[]"); job.setUpdatedAt(LocalDateTime.now());
            if (parsed.isEmpty()) {
                job.setStatus(Status.FAILED); job.setFailureReason("Bảng tính không có câu hỏi nào dưới dòng tiêu đề");
                event(jobId, null, actor, "FAILED", Map.of("reason", job.getFailureReason()));
                return;
            }
            stage(job, parsed);
            job.setStatus(Status.READY);
            event(jobId, null, actor, "EXTRACTED", Map.of("items", parsed.size(), "rows", parsed.size()));
        });
    }

    private void stage(QuestionImportJob job, List<ImportParser.Parsed> parsed) {
        int position = 0;
        for (var p : parsed) {
            var item = QuestionImportItem.builder().jobId(job.getId()).position(position++).content(p.content())
                    .questionType(p.type()).difficultyLevel(p.difficulty()).categoryId(job.getCategoryId())
                    .options(write(p.options().stream().map(o -> new ImportOption(o.content(), o.correct(), o.displayOrder())).toList()))
                    .expectedAnswer(p.expectedAnswer()).explanation(p.explanation()).sourcePage(p.page()).sourceMethod(p.method())
                    .confidence(BigDecimal.valueOf(p.confidence()).setScale(2, java.math.RoundingMode.HALF_UP)).rawText(p.rawText())
                    .flags(write(p.flags().stream().map(Enum::name).toList())).reviewRequired(p.reviewRequired()).build();
            validate(item);
            items.save(item);
        }
    }

    // ── AI generation ──────────────────────────────────────────────────────────────

    public AiStatus aiStatus(QuestionActor actor) {
        policy.requireAuthor(actor);
        return new AiStatus(ai.available(), ai.available() ? ai.model() : null, AI_MAX_QUESTIONS, AI_MAX_MATERIAL,
                ai.providers().stream().map(p -> new ProviderInfo(p.name(), p.model(), p.available(), p.coolingDown())).toList(), knowledge.webEnabled());
    }

    /** Creates an AI job (PROCESSING) and generates after commit; the teacher reviews items like a document import. */
    @Transactional
    public ImportJobResponse generate(AiGenerateRequest request, QuestionActor actor) {
        policy.requireAuthor(actor);
        if (!ai.available()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Chưa cấu hình nguồn sinh câu hỏi nào");
        if (request == null || request.topic() == null || request.topic().isBlank()) throw bad("Nhập chủ đề");
        if (request.categoryId() != null && !categories.existsById(request.categoryId())) throw bad("Danh mục không tồn tại");
        if (jobs.existsByOwnerUserIdAndFileKindAndStatus(actor.userId(), QuestionImportJob.FileKind.AI, Status.PROCESSING))
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Đang có một yêu cầu AI chưa xong; vui lòng đợi");
        int count = request.count() == null ? 5 : request.count();
        if (count < 1 || count > AI_MAX_QUESTIONS) throw bad("Số câu từ 1 đến " + AI_MAX_QUESTIONS);
        var types = request.questionTypes() == null || request.questionTypes().isEmpty()
                ? List.of(QuestionType.MULTIPLE_CHOICE) : List.copyOf(new LinkedHashSet<>(request.questionTypes()));
        var difficulty = request.difficulty() == null ? DifficultyLevel.MEDIUM : request.difficulty();
        String language = request.language() == null ? "vi" : request.language();
        String topic = request.topic().strip();
        String material = request.material() == null || request.material().isBlank() ? null : request.material().strip();
        if (material != null && material.length() > AI_MAX_MATERIAL) throw bad("Tài liệu tối đa " + AI_MAX_MATERIAL + " ký tự");
        var examples = Boolean.FALSE.equals(request.useBankExamples()) || request.categoryId() == null ? List.<String>of()
                : ownContents(actor.userId(), request.categoryId(), AI_EXAMPLES, difficulty, types);
        int exampleCount = examples.size();
        if (!Boolean.FALSE.equals(request.useBankExamples()) && types.contains(QuestionType.MULTIPLE_CHOICE)
                && examples.size() < AI_EXAMPLES) {
            var liveExamples = huggingFace.examples(Math.min(3, AI_EXAMPLES - examples.size()));
            examples = concat(examples, liveExamples);
        }
        var existing = request.categoryId() == null ? List.<String>of()
                : ownContents(actor.userId(), request.categoryId(), AI_DUPLICATE_SCOPE, null, List.of());
        boolean useWeb = material == null && !Boolean.FALSE.equals(request.useWebKnowledge()) && knowledge.webEnabled();
        var generation = new AiGeneration(topic, ai.model(), count, types, difficulty, language, material != null,
                material == null ? 0 : material.length(), exampleCount, useWeb, List.of());
        var now = LocalDateTime.now();
        var job = jobs.saveAndFlush(QuestionImportJob.builder().ownerUserId(actor.userId()).fileName(fileName("AI · " + truncate(topic, 200)))
                .fileKind(QuestionImportJob.FileKind.AI).fileSize(material == null ? 0 : material.length()).status(Status.PROCESSING)
                .warnings("[]").categoryId(request.categoryId()).defaultDifficulty(difficulty).generation(write(generation))
                .createdAt(now).updatedAt(now).build());
        event(job.getId(), null, actor.userId(), "AI_REQUESTED", generation);
        var prompt = new AiQuestionGenerator.Prompt(topic, material, examples, count, types, difficulty, language, request.cognitiveLevel());
        UUID id = job.getId(), owner = actor.userId();
        if (TransactionSynchronizationManager.isSynchronizationActive())
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { executor.execute(() -> runGeneration(id, prompt, existing, owner, useWeb)); }
            });
        return response(job);
    }

    public void runGeneration(UUID jobId, AiQuestionGenerator.Prompt prompt, List<String> existing, UUID actor) {
        runGeneration(jobId, prompt, existing, actor, false);
    }

    /**
     * Retrieval, then generation through the provider chain, all outside any transaction; the drafts are staged
     * atomically. The job records which provider answered and which knowledge sources were used.
     */
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.SUPPORTS)
    public void runGeneration(UUID jobId, AiQuestionGenerator.Prompt prompt, List<String> existing, UUID actor, boolean useWeb) {
        AiDrafts.Drafts drafts = null; String failure = null, model = null;
        var notes = new ArrayList<String>();
        List<KnowledgeSource> sources = List.of();
        try {
            var k = knowledge.retrieve(prompt.topic(), prompt.material(), prompt.language(), useWeb);
            notes.addAll(k.warnings());
            sources = k.sources().stream().map(s -> new KnowledgeSource(s.title(), s.url())).toList();
            var grounded = prompt.withMaterial(k.text());
            var cached = aiCache.get(grounded, ai.model());
            AiQuestionGenerator.Result result;
            if (cached.isPresent()) {
                result = cached.get();
                notes.add("Đã dùng kết quả AI đã lưu trong cache");
            } else {
                result = generateBatched(grounded);
            }
            model = result.model();
            drafts = AiDrafts.build(result.candidates(), prompt.count(), prompt.difficulty(), existing);
            // Rule-based drafts are built from the material itself; only model output gets the cross-check.
            if (drafts.items().isEmpty()) failure = "AI không tạo được câu hỏi hợp lệ; thử đổi chủ đề hoặc tài liệu";
            else {
                if (cached.isEmpty()) aiCache.put(grounded, ai.model(), result);
                if (model != null && !model.startsWith("local")) drafts = keyCheck.verify(drafts, k.text(), prompt.language());
                drafts = new AiDrafts.Drafts(drafts.items(), concat(concat(notes, result.warnings()), drafts.warnings()));
            }
        } catch (AiQuestionGenerator.GenerationException e) { failure = e.getMessage(); }
        catch (RuntimeException e) { failure = "Không tạo được câu hỏi bằng AI"; }
        String reason = failure == null ? null : truncate(failure + (notes.isEmpty() ? "" : " (" + String.join("; ", notes) + ")"), 1000);
        var staged = drafts; String usedModel = model; var usedSources = sources;
        tx.executeWithoutResult(status -> {
            var job = jobs.findByIdForUpdate(jobId).orElseThrow();
            if (job.getStatus() != Status.PROCESSING) return;
            job.setUpdatedAt(LocalDateTime.now());
            var g = generation(job);
            if (g != null) job.setGeneration(write(g.withResult(usedModel == null ? g.model() : usedModel, usedSources)));
            if (reason != null) {
                job.setStatus(Status.FAILED); job.setFailureReason(reason);
                event(jobId, null, actor, "FAILED", Map.of("reason", reason));
                return;
            }
            job.setWarnings(write(staged.warnings()));
            stage(job, staged.items());
            job.setStatus(Status.READY);
            event(jobId, null, actor, "AI_GENERATED", Map.of("items", staged.items().size(), "model", String.valueOf(usedModel), "sources", usedSources.size()));
        });
    }

    private AiQuestionGenerator.Result generateBatched(AiQuestionGenerator.Prompt prompt) {
        if (prompt.count() <= AI_BATCH_SIZE) return ai.generate(prompt);
        var candidates = new ArrayList<AiQuestionGenerator.Candidate>();
        var warnings = new ArrayList<String>();
        String model = null;
        int remaining = prompt.count();
        while (remaining > 0) {
            int count = Math.min(AI_BATCH_SIZE, remaining);
            var batchPrompt = new AiQuestionGenerator.Prompt(prompt.topic(), prompt.material(), prompt.examples(),
                    count, prompt.types(), prompt.difficulty(), prompt.language(), prompt.cognitiveLevel());
            var batch = ai.generate(batchPrompt);
            candidates.addAll(batch.candidates());
            warnings.addAll(batch.warnings());
            if (model == null) model = batch.model();
            else if (!Objects.equals(model, batch.model())) model = "mixed";
            remaining -= count;
        }
        warnings.add("Đã chia yêu cầu thành " + ((prompt.count() + AI_BATCH_SIZE - 1) / AI_BATCH_SIZE) + " lô nhỏ");
        return new AiQuestionGenerator.Result(candidates, warnings, model);
    }

    /** The actor's own non-archived questions in a category, newest first (bank context and duplicate check). */
    private List<String> ownContents(UUID owner, UUID category, int limit, DifficultyLevel difficulty, List<QuestionType> types) {
        var params = new MapSqlParameterSource().addValue("owner", owner).addValue("category", category).addValue("limit", limit);
        String difficultyOrder = "";
        String typeOrder = "";
        if (difficulty != null) {
            params.addValue("difficulty", difficulty.name());
            difficultyOrder = "CASE WHEN difficulty_level=:difficulty THEN 0 ELSE 1 END, ";
        }
        if (types != null && !types.isEmpty()) {
            params.addValue("types", types.stream().map(Enum::name).toList());
            typeOrder = "CASE WHEN question_type IN (:types) THEN 0 ELSE 1 END, ";
        }
        return jdbc.queryForList("SELECT content FROM questions WHERE created_by=:owner AND category_id IS NOT DISTINCT FROM :category AND status<>'ARCHIVED' "
                + "ORDER BY " + difficultyOrder + typeOrder + "updated_at DESC NULLS LAST, id", params, String.class)
                .stream().limit(limit).toList();
    }
    private static List<String> concat(List<String> a, List<String> b) { var all = new ArrayList<>(a); all.addAll(b); return all; }

    @EventListener(ApplicationReadyEvent.class) @Transactional
    public void failInterruptedJobs() {
        jobs.failStale(LocalDateTime.now().minusMinutes(1), LocalDateTime.now(), "Xử lý bị gián đoạn; vui lòng tải lại tệp");
    }

    public Page<ImportJobResponse> list(Pageable page, QuestionActor actor) {
        policy.requireAuthor(actor); bounds(page);
        return jobs.findByOwnerUserId(actor.userId(), PageRequest.of(page.getPageNumber(), page.getPageSize(),
                Sort.by(Sort.Direction.DESC, "createdAt").and(Sort.by("id")))).map(this::response);
    }
    public ImportJobResponse get(UUID id, QuestionActor actor) { return response(owned(id, actor)); }

    public Page<ImportItemResponse> items(UUID id, ItemFilter filter, Pageable page, QuestionActor actor) {
        var job = owned(id, actor); bounds(page);
        Specification<QuestionImportItem> spec = (r, q, b) -> b.equal(r.get("jobId"), job.getId());
        Specification<QuestionImportItem> open = (r, q, b) -> b.and(b.isNull(r.get("importedQuestionId")), b.isFalse(r.get("excluded")));
        spec = switch (filter == null ? ItemFilter.ALL : filter) {
            case ALL -> spec;
            case NEEDS_REVIEW -> spec.and(open).and((r, q, b) -> b.and(b.isTrue(r.get("reviewRequired")), b.isFalse(r.get("reviewed"))));
            case INVALID -> spec.and(open).and((r, q, b) -> b.isFalse(r.get("valid")));
            case IMPORTABLE -> spec.and(open).and((r, q, b) -> b.and(b.isTrue(r.get("valid")),
                    b.or(b.isFalse(r.get("reviewRequired")), b.isTrue(r.get("reviewed")))));
            case IMPORTED -> spec.and((r, q, b) -> b.isNotNull(r.get("importedQuestionId")));
            case EXCLUDED -> spec.and((r, q, b) -> b.and(b.isTrue(r.get("excluded")), b.isNull(r.get("importedQuestionId"))));
        };
        return items.findAll(spec, PageRequest.of(page.getPageNumber(), page.getPageSize(), Sort.by("position")))
                .map(i -> item(i, job));
    }

    @Transactional
    public ImportItemResponse update(UUID id, UUID itemId, ItemUpdate request, QuestionActor actor) {
        var job = editable(id, actor);
        var item = items.findByIdAndJobId(itemId, job.getId()).orElseThrow(this::missing);
        if (item.getImportedQuestionId() != null) throw conflict("Mục đã được import; sửa câu hỏi trong ngân hàng");
        if (!Objects.equals(request.version(), item.getVersion())) throw conflict("Mục đã thay đổi; tải lại trước khi sửa");
        var changed = new ArrayList<String>();
        if (request.content() != null) { item.setContent(request.content().strip()); changed.add("content"); }
        if (request.questionType() != null) { item.setQuestionType(request.questionType()); changed.add("questionType"); }
        if (request.difficultyLevel() != null) { item.setDifficultyLevel(request.difficultyLevel()); changed.add("difficultyLevel"); }
        if (request.categoryId() != null) { item.setCategoryId(request.categoryId()); changed.add("categoryId"); }
        if (request.options() != null) { item.setOptions(write(request.options().stream().map(o -> new ImportOption(o.content().strip(), o.correct(), o.displayOrder())).toList())); changed.add("options"); }
        if (request.expectedAnswer() != null) { item.setExpectedAnswer(blankNull(request.expectedAnswer())); changed.add("expectedAnswer"); }
        if (request.explanation() != null) { item.setExplanation(blankNull(request.explanation())); changed.add("explanation"); }
        if (request.reviewed() != null) { item.setReviewed(request.reviewed()); changed.add("reviewed"); }
        if (request.excluded() != null) { item.setExcluded(request.excluded()); changed.add("excluded"); }
        validate(item);
        item = items.saveAndFlush(item);
        event(job.getId(), item.getId(), actor.userId(), "ITEM_UPDATED", Map.of("fields", changed, "version", item.getVersion()));
        return item(item, job);
    }

    @Transactional
    public ImportSummary validateAll(UUID id, QuestionActor actor) {
        var job = editable(id, actor);
        var all = items.findByJobIdOrderByPosition(job.getId());
        for (var i : all) if (i.getImportedQuestionId() == null) validate(i);
        var summary = summary(all);
        event(job.getId(), null, actor.userId(), "VALIDATED", summary);
        return summary;
    }

    @Transactional
    public ImportJobResult importItems(UUID id, ImportRequest request, QuestionActor actor) {
        policy.requireAuthor(actor);
        var job = jobs.findByIdForUpdate(id).filter(j -> j.getOwnerUserId().equals(actor.userId())).orElseThrow(this::missing);
        if (job.getStatus() != Status.READY) throw conflict("Job chưa sẵn sàng hoặc đã huỷ");
        UUID bankId = request == null || request.bankId() == null ? banks.defaultPersonal(actor.userId()) : request.bankId();
        var bank = banks.get(bankId); banks.requireWrite(bank, actor);
        if (bank.getType() != QuestionBank.BankType.PERSONAL) throw bad("Import chỉ vào Personal Bank");
        var all = items.findByJobIdOrderByPosition(job.getId());
        var byId = new LinkedHashMap<UUID, QuestionImportItem>(); all.forEach(i -> byId.put(i.getId(), i));
        var wanted = request == null || request.itemIds() == null ? new ArrayList<>(byId.keySet()) : new ArrayList<>(new LinkedHashSet<>(request.itemIds()));
        var imported = new ArrayList<ImportedItem>(); var skipped = new ArrayList<SkippedItem>();
        boolean activate = request != null && Boolean.TRUE.equals(request.activate());
        var now = LocalDateTime.now();
        for (UUID itemId : wanted) {
            var item = byId.get(itemId);
            if (item == null) { skipped.add(new SkippedItem(itemId, "NOT_IN_JOB")); continue; }
            if (item.getImportedQuestionId() != null) { skipped.add(new SkippedItem(itemId, "ALREADY_IMPORTED")); continue; }
            validate(item);
            String reason = item.isExcluded() ? "EXCLUDED" : !item.isValid() ? "INVALID" : item.isReviewRequired() && !item.isReviewed() ? "NEEDS_REVIEW" : null;
            if (reason != null) { skipped.add(new SkippedItem(itemId, reason)); continue; }
            boolean aiJob = job.getFileKind() == QuestionImportJob.FileKind.AI;
            var generation = aiJob ? generation(job) : null;
            String label = aiJob ? job.getFileName() + " · " + (generation == null ? "AI" : generation.model())
                    : job.getFileName() + (item.getSourcePage() == null ? "" : " · trang " + item.getSourcePage());
            // AI questions keep their origin: AI_GENERATED, sourced from the teacher's material or the web page used.
            String webUrl = generation == null || generation.sources() == null ? null
                    : generation.sources().stream().map(KnowledgeSource::url).filter(Objects::nonNull).findFirst().orElse(null);
            var sourceType = !aiJob || generation != null && generation.hasMaterial() ? SourceType.USER_DOCUMENT
                    : webUrl != null ? SourceType.EXTERNAL_WEB : SourceType.NONE;
            var created = questions.importDraft(new CreateRequest(item.getCategoryId(), item.getContent(), item.getQuestionType(),
                    item.getDifficultyLevel(), truncate(label, 500), options(item).stream().map(o -> new OptionRequest(o.content(), o.correct(), o.displayOrder())).toList(),
                    item.getExpectedAnswer(), QuestionScope.PERSONAL, sourceType, (aiJob ? "ai:" : "import:") + job.getId() + ":" + item.getId(),
                    truncate(label, 500), sourceType == SourceType.EXTERNAL_WEB ? webUrl : null, item.getRawText(), item.getExplanation()), bankId, actor,
                    aiJob ? CreationMethod.AI_GENERATED : CreationMethod.IMPORT);
            if (activate) created = questions.activate(created.id(), created.questionVersion(), actor);
            item.setImportedQuestionId(created.id()); item.setImportedAt(now);
            imported.add(new ImportedItem(item.getId(), created.id()));
        }
        items.flush();
        job.setUpdatedAt(now);
        event(job.getId(), null, actor.userId(), "IMPORTED", Map.of("bankId", bankId, "imported", imported, "skipped", skipped, "activated", activate));
        return new ImportJobResult(imported, skipped, summary(all));
    }

    @Transactional
    public void discard(UUID id, QuestionActor actor) {
        policy.requireAuthor(actor);
        var job = jobs.findByIdForUpdate(id).filter(j -> j.getOwnerUserId().equals(actor.userId())).orElseThrow(this::missing);
        if (job.getStatus() == Status.DISCARDED) return;
        job.setStatus(Status.DISCARDED); job.setUpdatedAt(LocalDateTime.now());
        event(job.getId(), null, actor.userId(), "DISCARDED", Map.of());
    }

    /** Same rules as manual create (QuestionValidation); taxonomy is optional until activation. */
    void validate(QuestionImportItem item) {
        var errors = new ArrayList<ItemError>();
        Category category = null;
        if (item.getCategoryId() == null)
            errors.add(new ItemError("CATEGORY_REQUIRED", "Cần chọn danh mục"));
        else if ((category = categories.findById(item.getCategoryId()).orElse(null)) == null)
            errors.add(new ItemError("CATEGORY_NOT_FOUND", "Danh mục không tồn tại"));
        var options = options(item);
        boolean choice = item.getQuestionType() == QuestionType.MULTIPLE_CHOICE || item.getQuestionType() == QuestionType.TRUE_FALSE
                || item.getQuestionType() == QuestionType.MULTIPLE_RESPONSE;
        if (choice && options.stream().noneMatch(ImportOption::correct))
            errors.add(new ItemError("MISSING_CORRECT_ANSWER", "Chưa có đáp án đúng; hệ thống không tự đoán"));
        else {
            var q = Question.builder().category(category == null ? new Category() : category).content(item.getContent())
                    .questionType(item.getQuestionType()).difficultyLevel(item.getDifficultyLevel())
                    .expectedAnswer(item.getExpectedAnswer()).sourceExcerpt(item.getRawText()).build();
            for (var o : options) q.getOptions().add(QuestionOption.builder().question(q).content(o.content()).correct(o.correct()).displayOrder(o.displayOrder()).build());
            try { QuestionValidation.validate(q); }
            catch (IllegalArgumentException e) { errors.add(new ItemError("INVALID", e.getMessage())); }
        }
        item.setValid(errors.isEmpty());
        item.setErrors(write(errors));
    }

    private ImportItemResponse item(QuestionImportItem i, QuestionImportJob job) {
        return new ImportItemResponse(i.getId(), i.getPosition(), i.getVersion(), i.getContent(), i.getQuestionType(), i.getDifficultyLevel(),
                i.getCategoryId(), options(i), i.getExpectedAnswer(), i.getExplanation(),
                new SourceRef(job.getFileName(), i.getSourcePage(), i.getSourceMethod()), i.getConfidence(), i.getRawText(),
                read(i.getFlags(), new TypeReference<List<String>>() {}), i.isReviewRequired(), i.isReviewed(), i.isExcluded(), i.isValid(),
                read(i.getErrors(), new TypeReference<List<ItemError>>() {}), i.importable(), i.getImportedQuestionId(), i.getImportedAt());
    }
    private ImportJobResponse response(QuestionImportJob job) {
        return new ImportJobResponse(job.getId(), job.getFileName(), job.getFileKind(), job.getFileSize(), job.getPageCount(),
                job.getOcrPageCount(), job.getStatus(), job.getFailureReason(), read(job.getWarnings(), new TypeReference<List<String>>() {}),
                job.getCategoryId(), job.getDefaultDifficulty(), job.getCreatedAt(), job.getUpdatedAt(),
                summary(items.findByJobIdOrderByPosition(job.getId())), generation(job));
    }
    private AiGeneration generation(QuestionImportJob job) {
        return job.getGeneration() == null ? null : read(job.getGeneration(), new TypeReference<AiGeneration>() {});
    }
    private static ImportSummary summary(List<QuestionImportItem> all) {
        long valid = 0, invalid = 0, review = 0, importable = 0, imported = 0, excluded = 0;
        for (var i : all) {
            if (i.getImportedQuestionId() != null) { imported++; continue; }
            if (i.isExcluded()) { excluded++; continue; }
            if (i.isValid()) valid++; else invalid++;
            if (i.isReviewRequired() && !i.isReviewed()) review++;
            if (i.importable()) importable++;
        }
        return new ImportSummary(all.size(), valid, invalid, review, importable, imported, excluded);
    }
    private List<ImportOption> options(QuestionImportItem i) { return read(i.getOptions(), new TypeReference<List<ImportOption>>() {}); }
    private QuestionImportJob owned(UUID id, QuestionActor actor) {
        policy.requireAuthor(actor);
        return jobs.findById(id).filter(j -> j.getOwnerUserId().equals(actor.userId())).orElseThrow(this::missing);
    }
    private QuestionImportJob editable(UUID id, QuestionActor actor) {
        var job = owned(id, actor);
        if (job.getStatus() != Status.READY) throw conflict("Job chưa sẵn sàng hoặc đã huỷ");
        return job;
    }
    private void event(UUID job, UUID item, UUID actor, String action, Object detail) {
        jdbc.update("INSERT INTO question_import_events(job_id,item_id,actor_user_id,action,detail) VALUES(:job,:item,:actor,:action,:detail)",
                new MapSqlParameterSource().addValue("job", job).addValue("item", item).addValue("actor", actor)
                        .addValue("action", action).addValue("detail", write(detail)));
    }
    static String fileName(String original) {
        String name = original == null ? "" : original.replace('\\', '/');
        name = name.substring(name.lastIndexOf('/') + 1).replaceAll("\\p{Cntrl}", "").strip();
        if (name.isEmpty()) name = "tai-lieu";
        return name.length() > 255 ? name.substring(name.length() - 255) : name;
    }
    private static String truncate(String s, int max) { return s.length() > max ? s.substring(0, max) : s; }
    private static String blankNull(String s) { return s == null || s.isBlank() ? null : s.strip(); }
    private void bounds(Pageable page) { if (page.getPageSize() > 100) throw bad("size tối đa 100"); }
    private String write(Object value) { try { return json.writeValueAsString(value); } catch (Exception e) { throw new IllegalStateException(e); } }
    private <T> T read(String value, TypeReference<T> type) { try { return json.readValue(value, type); } catch (Exception e) { throw new IllegalStateException(e); } }
    private ResponseStatusException missing() { return new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy job import"); }
    private static ResponseStatusException bad(String m) { return new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
    private static ResponseStatusException conflict(String m) { return new ResponseStatusException(HttpStatus.CONFLICT, m); }
}
