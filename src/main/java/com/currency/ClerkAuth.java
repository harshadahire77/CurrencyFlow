
package com.currency;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.jwk.source.JWKSourceBuilder;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;

import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;

import com.sun.net.httpserver.HttpExchange;

import java.net.URI;
import java.util.Date;

public final class ClerkAuth {

    private final String issuer;
    private final String allowedOrigin;

    private final DefaultJWTProcessor<SecurityContext>
            processor;

    public ClerkAuth() {

        issuer = System.getenv("CLERK_ISSUER");
        allowedOrigin = System.getenv("CLERK_ALLOWED_ORIGIN");

        if (issuer == null || issuer.isBlank()) {
            throw new IllegalStateException(
                "CLERK_ISSUER is not configured"
            );
        }

        if (allowedOrigin == null || allowedOrigin.isBlank()) {
            throw new IllegalStateException(
                "CLERK_ALLOWED_ORIGIN is not configured"
            );
        }

        try {

            URI uri = URI.create(issuer);

            if (!"https".equalsIgnoreCase(uri.getScheme())
                    || uri.getHost() == null) {

                throw new IllegalArgumentException(
                    "Invalid Clerk issuer"
                );

            }

            JWKSource<SecurityContext> keySource =
                JWKSourceBuilder.<SecurityContext>create(
                    URI.create(
                        issuer + "/.well-known/jwks.json"
                    ).toURL()
                ).build();

            processor = new DefaultJWTProcessor<>();

            processor.setJWSKeySelector(
                new JWSVerificationKeySelector<>(
                    JWSAlgorithm.RS256,
                    keySource
                )
            );

        } catch (Exception e) {

            throw new IllegalStateException(
                "Could not configure Clerk verification",
                e
            );

        }
    }


    // Verified Clerk user identity

    public record ClerkUser(
        String userId,
        String sessionId
    ) {}


    // Authenticate an HTTP request

    public ClerkUser authenticate(HttpExchange exchange) {

        String authorization =
            exchange.getRequestHeaders()
                    .getFirst("Authorization");

        if (authorization == null ||
            !authorization.startsWith("Bearer ")) {

            return null;

        }

        String token =
            authorization.substring(7).trim();

        if (token.isEmpty() || token.length() > 16384) {
            return null;
        }

        try {

            JWTClaimsSet claims =
                processor.process(token, null);

            Date now = new Date();

            // Verify token issuer

            if (!issuer.equals(claims.getIssuer())) {
                return null;
            }

            // Verify expiration

            Date expiration =
                claims.getExpirationTime();

            if (expiration == null ||
                !expiration.after(now)) {

                return null;

            }

            // Verify not-before time

            Date notBefore =
                claims.getNotBeforeTime();

            if (notBefore == null ||
                notBefore.after(now)) {

                return null;

            }

            // Verify authorized frontend origin

            String authorizedParty =
                claims.getStringClaim("azp");

            if (!allowedOrigin.equals(authorizedParty)) {
                return null;
            }

            // Reject pending sessions

            if ("pending".equals(
                    claims.getStringClaim("sts"))) {

                return null;

            }

            // Read verified Clerk identifiers

            String userId = claims.getSubject();

            String sessionId =
                claims.getStringClaim("sid");

            if (userId == null ||
                !userId.startsWith("user_")) {

                return null;

            }

            if (sessionId == null ||
                !sessionId.startsWith("sess_")) {

                return null;

            }

            return new ClerkUser(userId, sessionId);

        } catch (Exception e) {

            return null;

        }
    }
}
