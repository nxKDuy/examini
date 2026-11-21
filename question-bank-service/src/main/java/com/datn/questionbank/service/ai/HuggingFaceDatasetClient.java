package com.datn.questionbank.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.*;
import org.springframework.web.util.UriComponentsBuilder;
import java.net.URI;
import java.util.*;
import java.util.concurrent.ThreadLocalRandom;

/** Optional few-shot examples from the public Hugging Face Datasets Server API. */
@Component
public class HuggingFaceDatasetClient {
    static final String ENDPOINT = "https://datasets-server.huggingface.co/rows";
    private final String dataset;
    private final String config;
    private final String split;
    private final RestTemplate http;

    public HuggingFaceDatasetClient(
            @Value("${question-bank.ai.huggingface-dataset:tridm/VMLU}") String dataset,
            @Value("${question-bank.ai.huggingface-config:default}") String config,
            @Value("${question-bank.ai.huggingface-split:train}") String split,
            @Value("${question-bank.ai.huggingface-timeout-ms:6000}") int timeoutMs) {
        this.dataset = dataset;
        this.config = config;
        this.split = split;
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Math.max(1000, timeoutMs));
        factory.setReadTimeout(Math.max(1000, timeoutMs));
        this.http = new RestTemplate(factory);
    }

    public List<String> examples(int count) {
        if (count <= 0 || dataset == null || dataset.isBlank()) return List.of();
        try {
            URI uri = UriComponentsBuilder.fromUriString(ENDPOINT)
                    .queryParam("dataset", dataset).queryParam("config", config).queryParam("split", split)
                    .queryParam("offset", ThreadLocalRandom.current().nextInt(0, 20))
                    .queryParam("length", Math.min(20, Math.max(count * 4, 8))).build().encode().toUri();
            String raw = http.getForObject(uri, String.class);
            var rows = new ArrayList<JsonNode>();
            for (JsonNode item : AiQuestionGeneratorJson.read(raw).path("rows")) rows.add(item.path("row"));
            Collections.shuffle(rows);
            var result = new ArrayList<String>();
            for (JsonNode row : rows) {
                String example = format(row);
                if (!example.isBlank()) result.add(example);
                if (result.size() == count) break;
            }
            return result;
        } catch (RestClientException e) {
            return List.of();
        } catch (Exception e) {
            return List.of();
        }
    }

    private static String format(JsonNode row) {
        String question = firstText(row, "question", "query", "content", "problem");
        if (question.isBlank()) return "";
        String options = firstText(row, "choices", "options", "answers");
        String answer = firstText(row, "answer", "label", "correct_answer", "target");
        var result = new StringBuilder(question);
        if (!options.isBlank()) result.append("\nĐáp án lựa chọn: ").append(options);
        if (!answer.isBlank()) result.append("\nĐáp án mẫu: ").append(answer);
        return result.toString();
    }

    private static String firstText(JsonNode row, String... names) {
        for (String name : names) {
            JsonNode value = row.path(name);
            if (value.isMissingNode() || value.isNull()) continue;
            if (value.isTextual()) return value.asText().strip();
            if (value.isArray()) {
                var values = new ArrayList<String>();
                value.forEach(v -> values.add(v.isTextual() ? v.asText() : v.toString()));
                return String.join(" | ", values);
            }
            return value.toString();
        }
        return "";
    }

    private static final class AiQuestionGeneratorJson {
        static JsonNode read(String raw) throws Exception {
            return AiJson.JSON.readTree(raw == null ? "{}" : raw);
        }
    }
}
