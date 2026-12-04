package com.datn.questionbank.service;

import com.datn.questionbank.dto.QuestionDto.OptionResponse;
import com.datn.questionbank.dto.QuestionDto.QuestionResponse;
import com.datn.questionbank.entity.PublicQuestion;
import com.datn.questionbank.repository.PublicQuestionItemRepository;
import com.datn.questionbank.repository.PublicQuestionRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.text.Normalizer;
import java.util.*;

/**
 * Practice on the public bank page, for guests too: checks one answer against the immutable snapshot of a published
 * post. The key never leaves the server before an answer is checked. Same rules as practice attempts
 * (exam-session-service PracticeScoring) and grading-service ObjectiveScoring: single choice and short answer all or
 * nothing, MULTIPLE_RESPONSE exact set, TRUE_FALSE_GROUP THPT scale, FILL_BLANK / MATCHING share per gap / pair.
 */
@Service @RequiredArgsConstructor
public class PublicPracticeService {
    public record CheckRequest(UUID itemId, String answer) {}
    public record CheckResponse(UUID itemId, double share, boolean correct, List<String> correctAnswers,
                                List<UUID> correctOptionIds, Map<String, Boolean> parts, String explanation) {}

    static final int MAX_ANSWER = 20_000;
    private static final Set<String> CHECKABLE = Set.of("MULTIPLE_CHOICE", "TRUE_FALSE", "SHORT_ANSWER", "MULTIPLE_RESPONSE",
            "TRUE_FALSE_GROUP", "FILL_BLANK", "MATCHING");
    private static final double[] GROUP_OF_FOUR = {0, 0.1, 0.25, 0.5, 1};

    private final PublicQuestionRepository publications;
    private final PublicQuestionItemRepository items;
    private final ObjectMapper json;

    @Transactional(readOnly = true)
    public CheckResponse check(UUID publicationId, CheckRequest req) {
        if (req == null || req.answer() == null || req.answer().isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Chưa có câu trả lời");
        if (req.answer().length() > MAX_ANSWER) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Câu trả lời quá dài");
        var p = publications.findById(publicationId).filter(x -> x.getStatus() == PublicQuestion.PublicationStatus.PUBLISHED)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy bài đăng công khai"));
        var rows = items.findByPublicationIdOrderByPosition(p.getId());
        String snapshot;
        UUID itemId;
        if (rows.isEmpty()) { snapshot = p.getSnapshot(); itemId = p.getId(); }
        else {
            var row = rows.stream().filter(i -> i.getId().equals(req.itemId())).findFirst()
                    .or(() -> rows.size() == 1 && (req.itemId() == null || p.getId().equals(req.itemId())) ? Optional.of(rows.getFirst()) : Optional.empty())
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy câu trong bài đăng"));
            snapshot = row.getSnapshot(); itemId = row.getId();
        }
        QuestionResponse q;
        try { q = json.readValue(snapshot, QuestionResponse.class); }
        catch (Exception e) { throw new IllegalStateException("Invalid immutable snapshot", e); }
        if (q.questionType() == null || !CHECKABLE.contains(q.questionType().name()))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Câu tự luận và câu nói cần giáo viên chấm");
        return score(itemId, q, req.answer());
    }

    static String normalize(String s) { return Normalizer.normalize(s == null ? "" : s, Normalizer.Form.NFC).replaceAll("(?U)\\s+", " ").trim(); }
    private static String fold(String s) { return normalize(s).toLowerCase(Locale.ROOT); }
    private static String[] pair(String o) { int i = o == null ? -1 : o.indexOf("=>"); return i < 0 ? null : new String[]{o.substring(0, i).strip(), o.substring(i + 2).strip()}; }
    private static List<String> alternatives(String o) { return Arrays.stream((o == null ? "" : o).split("\\|")).map(String::strip).filter(x -> !x.isEmpty()).toList(); }
    private JsonNode read(String a) { try { return json.readTree(a); } catch (Exception e) { return null; } }
    private static boolean correct(OptionResponse o) { return Boolean.TRUE.equals(o.correct()); }

    CheckResponse score(UUID itemId, QuestionResponse q, String answer) {
        var options = q.options() == null ? List.<OptionResponse>of() : q.options().stream().sorted(Comparator.comparingInt(OptionResponse::displayOrder)).toList();
        var parts = new LinkedHashMap<String, Boolean>();
        var key = new ArrayList<String>();
        var correctIds = new ArrayList<UUID>();
        String a = answer == null ? "" : answer.trim();
        double share;
        switch (q.questionType().name()) {
            case "MULTIPLE_CHOICE", "TRUE_FALSE" -> {
                options.stream().filter(PublicPracticeService::correct).forEach(o -> { correctIds.add(o.id()); key.add(o.content()); });
                share = options.stream().anyMatch(o -> correct(o) && o.id().toString().equals(a)) ? 1 : 0;
            }
            case "MULTIPLE_RESPONSE" -> {
                options.stream().filter(PublicPracticeService::correct).forEach(o -> { correctIds.add(o.id()); key.add(o.content()); });
                var chosen = new HashSet<String>(); var n = read(a); if (n != null && n.isArray()) n.forEach(v -> chosen.add(v.asText()));
                var want = new HashSet<String>(); correctIds.forEach(id -> want.add(id.toString()));
                share = chosen.equals(want) ? 1 : 0;
            }
            case "TRUE_FALSE_GROUP" -> {
                var n = read(a); int right = 0;
                for (int i = 0; i < options.size(); i++) {
                    var o = options.get(i); var v = n != null && n.isObject() ? n.get(o.id().toString()) : null;
                    boolean ok = v != null && v.isBoolean() && v.asBoolean() == correct(o); if (ok) right++; parts.put(o.id().toString(), ok);
                    key.add((char) ('a' + i) + ") " + o.content() + " — " + (correct(o) ? "Đúng" : "Sai"));
                }
                share = options.size() == 4 ? GROUP_OF_FOUR[right] : options.isEmpty() ? 0 : (double) right / options.size();
            }
            case "FILL_BLANK", "MATCHING" -> {
                boolean matching = "MATCHING".equals(q.questionType().name()); var n = read(a); int right = 0;
                for (int i = 0; i < options.size(); i++) {
                    var o = options.get(i);
                    var v = n != null && n.isObject() && n.get(o.id().toString()) != null ? n.get(o.id().toString()).asText("") : "";
                    boolean ok;
                    if (matching) { var p = pair(o.content()); ok = p != null && !v.isBlank() && fold(p[1]).equals(fold(v)); key.add(p == null ? o.content() : p[0] + " → " + p[1]); }
                    else { ok = !v.isBlank() && alternatives(o.content()).stream().anyMatch(x -> fold(x).equals(fold(v))); key.add("(" + (i + 1) + ") " + String.join(" / ", alternatives(o.content()))); }
                    if (ok) right++; parts.put(o.id().toString(), ok);
                }
                share = options.isEmpty() ? 0 : (double) right / options.size();
            }
            case "SHORT_ANSWER" -> {
                if (q.expectedAnswer() != null) key.add(q.expectedAnswer());
                share = normalize(q.expectedAnswer()).equals(normalize(a)) ? 1 : 0;
            }
            default -> throw new ResponseStatusException(HttpStatus.CONFLICT, "Câu tự luận và câu nói cần giáo viên chấm");
        }
        share = Math.round(share * 1000) / 1000.0;
        return new CheckResponse(itemId, share, share >= 1, key, correctIds, parts, q.explanation());
    }
}
