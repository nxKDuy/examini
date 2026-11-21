package com.datn.questionbank.service.ai;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.Optional;

/** Best-effort cache for raw AI output; a Redis outage must not disable generation. */
@Component
public class AiGenerationCache {
    private static final Logger log = LoggerFactory.getLogger(AiGenerationCache.class);
    private final StringRedisTemplate redis;
    private final ObjectMapper json;
    private final Duration ttl;

    public AiGenerationCache(StringRedisTemplate redis, ObjectMapper json,
            @Value("${question-bank.ai.cache-ttl-minutes:180}") long ttlMinutes) {
        this.redis = redis;
        this.json = json;
        this.ttl = Duration.ofMinutes(Math.max(1, ttlMinutes));
    }

    public Optional<AiQuestionGenerator.Result> get(AiQuestionGenerator.Prompt prompt, String providerModel) {
        String key = key(prompt, providerModel);
        try {
            String value = redis.opsForValue().get(key);
            return value == null ? Optional.empty() : Optional.of(json.readValue(value, AiQuestionGenerator.Result.class));
        } catch (DataAccessException | JsonProcessingException e) {
            log.debug("AI cache read skipped: {}", e.getMessage());
            return Optional.empty();
        }
    }

    public void put(AiQuestionGenerator.Prompt prompt, String providerModel, AiQuestionGenerator.Result result) {
        try {
            redis.opsForValue().set(key(prompt, providerModel), json.writeValueAsString(result), ttl);
        } catch (DataAccessException | JsonProcessingException e) {
            log.debug("AI cache write skipped: {}", e.getMessage());
        }
    }

    private String key(AiQuestionGenerator.Prompt prompt, String providerModel) {
        try {
            String input = json.writeValueAsString(new CacheInput(prompt, providerModel));
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8));
            return "question-bank:ai:v1:" + HexFormat.of().formatHex(digest);
        } catch (Exception e) {
            throw new IllegalStateException("Không tạo được khóa cache AI", e);
        }
    }

    private record CacheInput(AiQuestionGenerator.Prompt prompt, String providerModel) {}
}
