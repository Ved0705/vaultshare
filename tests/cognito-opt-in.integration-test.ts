import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { CognitoIdentityProviderClient, InitiateAuthCommand } from "@aws-sdk/client-cognito-identity-provider";

/**
 * Opt-in test against a real, dedicated development Cognito user pool.
 * Skipped unless every COGNITO_TEST_* variable is set. The app client must
 * allow USER_PASSWORD_AUTH. Tokens and credentials are never printed.
 */
const configuration = {
    region: process.env.COGNITO_TEST_REGION,
    userPoolId: process.env.COGNITO_TEST_USER_POOL_ID,
    clientId: process.env.COGNITO_TEST_CLIENT_ID,
    userInfoUrl: process.env.COGNITO_TEST_USERINFO_URL,
    username: process.env.COGNITO_TEST_USERNAME,
    password: process.env.COGNITO_TEST_PASSWORD,
};
const missing = Object.entries(configuration).filter(([, value]) => !value).map(([key]) => key);
const skip = missing.length > 0 ? `Cognito opt-in test not configured (missing ${missing.join(", ")})` : false;

test("Cognito sign-in, token verification, user provisioning and bad-token rejection", { skip }, async () => {
    // Point the app's own verifier and provisioning at the test pool before they load.
    Object.assign(process.env, {
        COGNITO_REGION: configuration.region,
        COGNITO_USER_POOL_ID: configuration.userPoolId,
        COGNITO_CLIENT_ID: configuration.clientId,
        COGNITO_USERINFO_URL: configuration.userInfoUrl,
    });
    const [{ accessTokenVerifier }, { getOrCreateUser }, { pool }] = await Promise.all([
        import("../src/infrastructure/cognito/token-verifier.js"),
        import("../src/modules/users/user.service.js"),
        import("../src/db/client.js"),
    ]);
    const client = new CognitoIdentityProviderClient({ region: configuration.region! });
    try {
        const response = await client.send(new InitiateAuthCommand({
            AuthFlow: "USER_PASSWORD_AUTH",
            ClientId: configuration.clientId!,
            AuthParameters: { USERNAME: configuration.username!, PASSWORD: configuration.password! },
        }));
        const token = response.AuthenticationResult?.AccessToken;
        assert.ok(typeof token === "string" && token.length > 0, "Cognito did not return an access token");
        console.log("PASS: sign-in returned an access token");

        const claims = await accessTokenVerifier.verify(token);
        assert.equal(typeof claims.sub, "string");
        console.log("PASS: the app's verifier accepts the token");

        const user = await getOrCreateUser(token, claims.sub);
        assert.equal(user.cognitoSub, claims.sub);
        const again = await getOrCreateUser(token, claims.sub);
        assert.equal(again.id, user.id, "provisioning is idempotent");
        console.log("PASS: user provisioned (idempotent)");

        // A token with one character changed must fail signature checks; don't print it.
        const tampered = token.slice(0, -2) + (token.at(-2) === "A" ? "B" : "A") + token.at(-1);
        await assert.rejects(accessTokenVerifier.verify(tampered), () => true);
        await assert.rejects(accessTokenVerifier.verify("not.a.token"), () => true);
        await assert.rejects(getOrCreateUser("not.a.token", claims.sub), () => true);
        await assert.rejects(getOrCreateUser(token, "00000000-0000-0000-0000-000000000000"), () => true);
        console.log("PASS: tampered, malformed and mismatched tokens are rejected");
        // The provisioned test account is left in place; provisioning is idempotent.
    } finally {
        client.destroy();
        await pool.end();
    }
});
