package com.datn.gateway.filter;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.gateway.filter.GatewayFilter;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Mono;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class JwtAuthFilterTest {

    private static final String SECRET = "0123456789abcdef0123456789abcdef";
    private static final SecretKey KEY = Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8));
    private final JwtAuthFilter filter = new JwtAuthFilter();
    private final GatewayFilter gatewayFilter = filter.apply(new JwtAuthFilter.Config());

    @BeforeEach
    void setSecret() {
        ReflectionTestUtils.setField(filter, "secret", SECRET);
    }

    @Test
    void overwritesAllSpoofedIdentityHeadersFromVerifiedAccessToken() {
        String userId = UUID.randomUUID().toString();
        ServerWebExchange forwarded = forward(MockServerHttpRequest.get("/questions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token(userId, "STUDENT", "STUDENT", "NONE", "user@example.com", "access"))
                .header("X-User-Id", "user-B")
                .header("X-User-Email", "attacker@example.com")
                .header("X-User-Role", "ADMIN")
                .header("X-User-Persona", "TEACHER")
                .header("X-System-Privilege", "ADMIN")
                .build());

        assertEquals(userId, forwarded.getRequest().getHeaders().getFirst("X-User-Id"));
        assertEquals("user@example.com", forwarded.getRequest().getHeaders().getFirst("X-User-Email"));
        assertEquals("STUDENT", forwarded.getRequest().getHeaders().getFirst("X-User-Role"));
        assertEquals("STUDENT", forwarded.getRequest().getHeaders().getFirst("X-User-Persona"));
        assertEquals("NONE", forwarded.getRequest().getHeaders().getFirst("X-System-Privilege"));
    }

    @Test
    void acceptsAccessTokenOnProtectedRouteAndKeepsLegitimateAdminPrivilege() {
        ServerWebExchange forwarded = forward(MockServerHttpRequest.get("/exams")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token(UUID.randomUUID().toString(), "ADMIN", null, "ADMIN", "admin@example.com", "access"))
                .build());

        assertEquals("ADMIN", forwarded.getRequest().getHeaders().getFirst("X-User-Role"));
        assertEquals("ADMIN", forwarded.getRequest().getHeaders().getFirst("X-System-Privilege"));
    }

    @Test
    void legacyPersonalRoleSuppliesPersonaAndMissingPrivilegeDefaultsToNone() {
        ServerWebExchange forwarded = forward(MockServerHttpRequest.get("/questions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token(UUID.randomUUID().toString(), "TEACHER", null, null, null, "access"))
                .build());

        assertEquals("TEACHER", forwarded.getRequest().getHeaders().getFirst("X-User-Role"));
        assertEquals("TEACHER", forwarded.getRequest().getHeaders().getFirst("X-User-Persona"));
        assertEquals("NONE", forwarded.getRequest().getHeaders().getFirst("X-System-Privilege"));
    }

    @Test
    void rejectsRefreshExpiredTamperedMalformedAndMissingTokensOnProtectedRoutes() {
        assertRejected(MockServerHttpRequest.get("/questions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token(UUID.randomUUID().toString(), "STUDENT", "STUDENT", "NONE", null, "refresh"))
                .build());
        assertRejected(MockServerHttpRequest.get("/questions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + expiredToken())
                .build());
        assertRejected(MockServerHttpRequest.get("/questions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenWithKey(UUID.randomUUID().toString(), "access", Keys.hmacShaKeyFor("fedcba9876543210fedcba9876543210".getBytes(StandardCharsets.UTF_8))))
                .build());
        assertRejected(MockServerHttpRequest.get("/questions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer not-a-jwt")
                .build());
        assertRejected(MockServerHttpRequest.get("/questions").build());
    }

    @Test
    void rejectsMissingRequiredClaimsAndInconsistentPrivilegeClaims() {
        assertRejected(MockServerHttpRequest.get("/questions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + Jwts.builder().claim("type", "access")
                        .expiration(new Date(System.currentTimeMillis() + 60_000)).signWith(KEY).compact())
                .build());
        assertRejected(MockServerHttpRequest.get("/questions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + Jwts.builder().subject(UUID.randomUUID().toString())
                        .expiration(new Date(System.currentTimeMillis() + 60_000)).signWith(KEY).compact())
                .build());
        assertRejected(MockServerHttpRequest.get("/questions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token(UUID.randomUUID().toString(), "ADMIN", null, "NONE", null, "access"))
                .build());
    }

    @Test
    void publicAuthRequestsRemainAvailableButIdentityHeadersAreStripped() {
        for (String path : new String[]{"/auth/login", "/auth/register", "/auth/refresh", "/auth/google", "/auth/password/forgot", "/auth/password/reset",
                "/auth-service/auth/login", "/auth-service/auth/register", "/auth-service/auth/refresh", "/auth-service/auth/google"}) {
            ServerWebExchange forwarded = forward(MockServerHttpRequest.post(path)
                    .header("X-User-Id", "spoof")
                    .header("X-User-Role", "ADMIN")
                    .header("X-System-Privilege", "ADMIN")
                    .build());
            assertNull(forwarded.getRequest().getHeaders().getFirst("X-User-Id"));
            assertNull(forwarded.getRequest().getHeaders().getFirst("X-User-Role"));
            assertNull(forwarded.getRequest().getHeaders().getFirst("X-System-Privilege"));
        }
        for (String path : new String[]{"/auth/providers", "/auth-service/auth/providers"})
            assertNull(forward(MockServerHttpRequest.get(path).header("X-User-Id", "spoof").build()).getRequest().getHeaders().getFirst("X-User-Id"));
    }

    @Test
    void websocketHandshakeRequiresAccessTokenAndReplacesSpoofedIdentity() {
        assertRejected(MockServerHttpRequest.get("/ws/info").build());

        String userId = UUID.randomUUID().toString();
        ServerWebExchange websocket = forward(MockServerHttpRequest.get("/ws/info")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token(userId, "STUDENT", "STUDENT", "NONE", null, "access"))
                .header("X-User-Id", "spoof")
                .header("X-User-Role", "ADMIN")
                .header("X-User-Persona", "TEACHER")
                .header("X-System-Privilege", "ADMIN")
                .build());
        assertEquals(userId, websocket.getRequest().getHeaders().getFirst("X-User-Id"));
        assertEquals("STUDENT", websocket.getRequest().getHeaders().getFirst("X-User-Role"));
        assertEquals("STUDENT", websocket.getRequest().getHeaders().getFirst("X-User-Persona"));
        assertEquals("NONE", websocket.getRequest().getHeaders().getFirst("X-System-Privilege"));
    }

    @Test
    void authLogoutAndMeAreProtectedAndPublicPatternsAreExact() {
        assertRejected(MockServerHttpRequest.post("/auth/logout").build());
        assertRejected(MockServerHttpRequest.get("/auth/me").build());
        assertRejected(MockServerHttpRequest.post("/auth/login/anything").build());
        assertRejected(MockServerHttpRequest.get("/auth/login").build());
        // Only the read-only providers route is public for GET; POST to it and GET elsewhere still need a token.
        assertRejected(MockServerHttpRequest.post("/auth/providers").build());
        assertRejected(MockServerHttpRequest.get("/auth/google").build());
        // Account routes always need a token.
        assertRejected(MockServerHttpRequest.get("/auth/account").build());
        assertRejected(MockServerHttpRequest.get("/auth/admin/users").build());
    }

    @Test
    void internalRoutesNeverReachDownstreamEvenWithSignedAdminAndServiceHeaders() {
        for (String path : new String[]{"/auth/internal/contacts", "/auth/internal/contacts/",
                "/auth-service/auth/internal/contacts", "/auth/%69nternal/contacts",
                "/auth/%2569nternal/contacts", "/auth/internal;param=1/contacts",
                "/auth/internal%2Fcontacts", "/auth//internal/contacts",
                "/exams/123/internal/notification-recipients",
                "/exam-service/exams/123/internal/grading", "/sessions/123/internal/answers"}) {
            ServerWebExchange exchange = MockServerWebExchange.from(MockServerHttpRequest.post(path)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + token(UUID.randomUUID().toString(),
                            "ADMIN", null, "ADMIN", null, "access"))
                    .header("X-Service-Token", "test-only-service-credential").build());
            gatewayFilter.filter(exchange, next -> {
                fail("internal path must not reach downstream: " + path);
                return Mono.empty();
            }).block();
            assertEquals(HttpStatus.NOT_FOUND, exchange.getResponse().getStatusCode(), path);
        }
    }

    @Test
    void publicTrafficCannotForwardServiceCredentialsOrQuestionOwnerHeaders() {
        for (String path : new String[]{"/auth/register", "/questions/batch"}) {
            ServerWebExchange forwarded = forward(MockServerHttpRequest.post(path)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + token(UUID.randomUUID().toString(),
                            "TEACHER", "TEACHER", "NONE", null, "access"))
                    .header("X-Service-Token", "test-only-service-credential")
                    .header("X-Question-Owner-Id", UUID.randomUUID().toString()).build());
            assertNull(forwarded.getRequest().getHeaders().getFirst("X-Service-Token"));
            assertNull(forwarded.getRequest().getHeaders().getFirst("X-Question-Owner-Id"));
            if (path.startsWith("/questions")) {
                assertEquals("NONE", forwarded.getRequest().getHeaders().getFirst("X-System-Privilege"));
            }
        }
    }

    @Test
    void publicQuestionReadsAllowAnonymousGetButMutationsStayProtected() {
        for (String path : new String[]{
                "/public-questions",
                "/public-questions/taxonomy",
                "/public-questions/123e4567-e89b-12d3-a456-426614174000"}) {
            ServerWebExchange forwarded = forward(MockServerHttpRequest.get(path)
                    .header("X-User-Id", "spoofed").build());
            assertNull(forwarded.getRequest().getHeaders().getFirst("X-User-Id"), path);
        }
        ServerWebExchange check = forward(MockServerHttpRequest.post("/public-questions/123e4567-e89b-12d3-a456-426614174000/check")
                .header("X-User-Id", "spoofed").build());
        assertNull(check.getRequest().getHeaders().getFirst("X-User-Id"), "guest answer checks stay anonymous");
        assertRejected(MockServerHttpRequest.post("/public-questions/123e4567-e89b-12d3-a456-426614174000/fork").build());
        assertRejected(MockServerHttpRequest.put("/public-questions/123e4567-e89b-12d3-a456-426614174000/bookmark").build());
        assertRejected(MockServerHttpRequest.post("/public-questions/123e4567-e89b-12d3-a456-426614174000/view").build());
        assertRejected(MockServerHttpRequest.put("/public-questions/123e4567-e89b-12d3-a456-426614174000/rating").build());
    }

    @Test
    void calendarFeedIsTheOnlyAnonymousExamRoute() {
        var feed = forward(MockServerHttpRequest.get("/exams/calendar/feed/AbCdEfGhIjKlMnOpQrStUvWxYz12.ics").header("X-User-Id", "spoofed").build());
        assertNull(feed.getRequest().getHeaders().getFirst("X-User-Id"), "identity headers are still stripped");
        assertRejected(MockServerHttpRequest.get("/exams/calendar/feed").build());
        assertRejected(MockServerHttpRequest.get("/exams/calendar/feed/short.ics").build());
        assertRejected(MockServerHttpRequest.post("/exams/calendar/feed/AbCdEfGhIjKlMnOpQrStUvWxYz12.ics").build());
        assertRejected(MockServerHttpRequest.get("/exams/calendar/feed/AbCdEfGhIjKlMnOpQrStUvWxYz12.ics/../../exams").build());
    }

    private ServerWebExchange forward(MockServerHttpRequest request) {
        AtomicReference<ServerWebExchange> forwarded = new AtomicReference<>();
        ServerWebExchange exchange = MockServerWebExchange.from(request);
        gatewayFilter.filter(exchange, next -> {
            forwarded.set(next);
            return Mono.empty();
        }).block();
        assertNotNull(forwarded.get(), "request should be forwarded");
        return forwarded.get();
    }

    private void assertRejected(MockServerHttpRequest request) {
        ServerWebExchange exchange = MockServerWebExchange.from(request);
        AtomicReference<Boolean> forwarded = new AtomicReference<>(false);
        gatewayFilter.filter(exchange, next -> {
            forwarded.set(true);
            return Mono.empty();
        }).block();
        assertEquals(HttpStatus.UNAUTHORIZED, exchange.getResponse().getStatusCode());
        assertFalse(forwarded.get(), "invalid request must not reach downstream");
    }

    private static String token(String subject, String role, String persona, String privilege, String email, String type) {
        var builder = Jwts.builder().subject(subject).claim("type", type);
        if (role != null) builder.claim("role", role);
        if (persona != null) builder.claim("persona", persona);
        if (privilege != null) builder.claim("systemPrivilege", privilege);
        if (email != null) builder.claim("email", email);
        return builder.expiration(new Date(System.currentTimeMillis() + 60_000)).signWith(KEY).compact();
    }

    private static String tokenWithKey(String subject, String type, SecretKey signingKey) {
        return Jwts.builder().subject(subject).claim("type", type)
                .expiration(new Date(System.currentTimeMillis() + 60_000)).signWith(signingKey).compact();
    }

    private static String expiredToken() {
        return Jwts.builder().subject(UUID.randomUUID().toString()).claim("type", "access")
                .claim("role", "STUDENT").claim("persona", "STUDENT").claim("systemPrivilege", "NONE")
                .expiration(new Date(System.currentTimeMillis() - 60_000)).signWith(KEY).compact();
    }
}
