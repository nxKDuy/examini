package com.datn.questionbank.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.*;
import java.util.*;

/** Optional live knowledge retrieval. A missing key or provider failure is intentionally non-fatal. */
@Component
public class TavilyClient {
    static final int MAX_RESULTS = 4, MAX_CONTENT_CHARS = 5000;
    private final String apiKey;
    private final String endpoint;
    private final RestTemplate http;

    public record Result(String answer, List<Page> pages, String warning) {
        static Result empty(String warning) { return new Result(null, List.of(), warning); }
    }
    public record Page(String title, String url, String content) {}

    public TavilyClient(
            @Value("${question-bank.ai.tavily-api-key:}") String apiKey,
            @Value("${question-bank.ai.tavily-base-url:https://api.tavily.com/search}") String endpoint,
            @Value("${question-bank.ai.tavily-timeout-ms:7000}") int timeoutMs) {
        this.apiKey = apiKey == null ? "" : apiKey.strip();
        this.endpoint = endpoint == null || endpoint.isBlank() ? "https://api.tavily.com/search" : endpoint.strip();
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Math.max(1000, timeoutMs));
        factory.setReadTimeout(Math.max(1000, timeoutMs));
        this.http = new RestTemplate(factory);
    }

    public boolean available() { return !apiKey.isEmpty(); }

    public Result search(String topic, String language) {
        if (!available()) return Result.empty(null);
        var body = new LinkedHashMap<String, Object>();
        body.put("api_key", apiKey);
        body.put("query", topic + ("en".equalsIgnoreCase(language) ? "" : " tiếng Việt"));
        body.put("search_depth", "basic");
        body.put("max_results", MAX_RESULTS);
        body.put("include_answer", true);
        body.put("include_raw_content", false);
        var headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setAccept(List.of(MediaType.APPLICATION_JSON));
        try {
            String raw = http.postForObject(endpoint, new HttpEntity<>(body, headers), String.class);
            JsonNode root = AiJson.JSON.readTree(raw == null ? "{}" : raw);
            String answer = clean(root.path("answer").asText(""));
            var pages = new ArrayList<Page>();
            for (JsonNode item : root.path("results")) {
                String content = clean(item.path("content").asText(""));
                if (content.isEmpty()) continue;
                pages.add(new Page(item.path("title").asText("Tavily"), item.path("url").asText(""), content));
            }
            if (answer.isEmpty() && pages.isEmpty()) return Result.empty("Tavily không trả về nội dung phù hợp");
            return new Result(answer.isEmpty() ? null : answer, pages, null);
        } catch (HttpStatusCodeException e) {
            return Result.empty("Tavily không khả dụng (" + e.getStatusCode().value() + ")");
        } catch (RestClientException e) {
            return Result.empty("Tavily không phản hồi");
        } catch (Exception e) {
            return Result.empty("Tavily trả về dữ liệu không hợp lệ");
        }
    }

    private static String clean(String text) {
        String value = text == null ? "" : text.strip();
        return value.length() > MAX_CONTENT_CHARS ? value.substring(0, MAX_CONTENT_CHARS) : value;
    }
}
