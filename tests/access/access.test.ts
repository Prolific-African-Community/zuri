import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { PDFDocument, PDFDict, PDFName } from "pdf-lib";
import { billingAllowed, changePersonalPassword, completePassword, redeemAccessCode, resolveSession, sendAccessCode, signInWithPassword } from "../../lib/access-accounts";
import { provisionBillingCompany, saveAccessUser, setAccessDisabled } from "../../lib/admin-access";
import { createSessionToken } from "../../lib/auth";
import { saveCompanyForm } from "../../lib/billing/company-logo";
import { customerWhere, documentWhere } from "../../lib/billing/scope";
import { changeStatus, copyDocument, issueDocument, previewDocument, saveCustomer, saveDraft } from "../../lib/billing/service";
import { getPrisma } from "../../lib/prisma";
import { company as profile, draft } from "../billing/fixtures";

const database = process.env.BILLING_TEST_DATABASE_URL;
const origin = process.env.ZURI_ACCESS_TEST_ORIGIN;

test("Comptes personnels, isolation Facturation et révocation sur le serveur Next.js", async () => {
  assert.match(database ?? "", /^postgres(?:ql)?:\/\/[^@]+@127\.0\.0\.1:\d+\/zuri_billing_qa$/);
  assert.match(origin ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
  process.env.DATABASE_URL = database;
  assert.ok(process.env.AUTH_SECRET);
  const db = getPrisma();
  const suffix = Date.now();
  const adminEmail = `prolific-${suffix}@example.test`;
  const memberEmail = `vincent-${suffix}@example.test`;
  process.env.AUTH_PRIMARY_ADMIN_EMAIL = adminEmail;

  const createCompany = (name: string) =>
    provisionBillingCompany(name, profile.address, profile.country, profile.vatStatus, profile.vatNumber);

  async function get(path: string, token: string, workspaceId?: string) {
    const cookie = `zuri_session=${token}${workspaceId ? `; zuri_billing_workspace=${workspaceId}` : ""}`;
    return fetch(origin + path, { headers: { cookie }, redirect: "manual" });
  }

  const password = "Local fictitious test password!";
  async function submit(base: string, values: Record<string, string>, cookie?: string) {
    const page = await fetch(origin + base, { headers: cookie ? { cookie } : {} });
    const form = new FormData();
    for (const [, name, value] of (await page.text()).split("</form>")[0].matchAll(/name="(\$ACTION[^"]+)"(?: value="([^"]*)")?/g))
      form.set(name, (value ?? "").replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
    assert.ok([...form.keys()].some((key) => key.startsWith("$ACTION_REF_")));
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    return fetch(origin + base, {
      method: "POST", headers: { origin: origin!, ...(cookie ? { cookie } : {}) },
      body: form, redirect: "manual",
    });
  }
  async function login(email: string, viaHttp = false) {
    const existing = await signInWithPassword(email, password);
    if (existing) return createSessionToken(existing);
    let code = "";
    assert.equal(await sendAccessCode(email, async (recipient, value) => {
      assert.equal(recipient, email);
      code = value;
    }), true);
    assert.equal(await sendAccessCode(email, async () => assert.fail("duplicate email")), false);
    assert.equal(await redeemAccessCode("wrong@example.test", code), null);
    if (viaHttp) {
      const verify = await submit("/login?flow=invitation", { mode: "redeem", email, code });
      assert.equal(verify.status, 303);
      assert.match(verify.headers.get("location") ?? "", /flow=password$/);
      assert.doesNotMatch(verify.headers.get("set-cookie") ?? "", /zuri_session=/);
      const grant = verify.headers.get("set-cookie")?.match(/zuri_password_grant=[^;,]+/)?.[0];
      assert.ok(grant);
      const setup = await submit("/login?flow=password", { mode: "complete", password, confirmation: password }, grant);
      assert.equal(setup.status, 303);
      const signedIn = await submit("/login", { mode: "password", email, password });
      assert.equal(signedIn.status, 303);
      const token = signedIn.headers.get("set-cookie")?.match(/zuri_session=([^;]+)/)?.[1];
      assert.ok(token);
      assert.equal(await redeemAccessCode(email, code), null);
      return decodeURIComponent(token);
    }
    const raced = await Promise.all([redeemAccessCode(email, code), redeemAccessCode(email, code)]);
    assert.equal(raced.filter(Boolean).length, 1);
    const grant = raced.find((value) => value !== null)!;
    const account = await completePassword(grant, password);
    assert.ok(account);
    assert.equal(await completePassword(grant, password), null);
    return createSessionToken(account);
  }

  try {
    const prolific = await createCompany(`Prolific QA ${suffix}`);
    const vincent = await createCompany(`Vincent QA ${suffix}`);
    const third = await db.billingCompany.create({ data: {
      workspaceId: vincent.workspace.id, name: "Société privée QA", profile,
    } });
    const foreignBrand = await db.brand.create({ data: {
      workspaceId: vincent.workspace.id, name: "Brand privée QA", slug: "privee",
    } });
    const adminForm = new FormData();
    adminForm.set("email", adminEmail);
    await saveAccessUser(adminForm);
    const memberForm = new FormData();
    memberForm.set("email", memberEmail);
    memberForm.set("billing", "on");
    memberForm.set("company", vincent.company.id);
    memberForm.set("brand", vincent.brand.id);
    const member = await saveAccessUser(memberForm);
    assert.ok(member);
    const [adminToken, memberToken] = await Promise.all([login(adminEmail, true), login(memberEmail)]);
    async function moduleAccount(module: "marketing" | "sales") {
      const email = `${module}-${suffix}@example.test`;
      const form = new FormData();
      form.set("email", email);
      form.set(module, "on");
      form.set("brand", vincent.brand.id);
      const user = await saveAccessUser(form);
      assert.ok(user);
      return login(email);
    }
    const [marketingToken, salesToken] = await Promise.all([moduleAccount("marketing"), moduleAccount("sales")]);
    await db.observation.createMany({ data: [
      { brandId: vincent.brand.id, content: "Capture-autorisee-QA" },
      { brandId: foreignBrand.id, content: "Capture-privee-QA" },
    ] });
    await db.salesCampaign.createMany({ data: [
      { brandId: vincent.brand.id, name: "Campagne-autorisee-QA", offer: "Offre QA" },
      { brandId: foreignBrand.id, name: "Campagne-privee-QA", offer: "Offre QA" },
    ] });
    const ownCampaign = await db.salesCampaign.findFirstOrThrow({ where: { brandId: vincent.brand.id } });
    const foreignCampaign = await db.salesCampaign.findFirstOrThrow({ where: { brandId: foreignBrand.id } });
    const foreignProspect = await db.prospect.create({ data: {
      brandId: foreignBrand.id, campaignId: foreignCampaign.id, name: "Prospect-prive-QA",
    } });
    await db.prospect.createMany({ data: [
      { brandId: vincent.brand.id, campaignId: ownCampaign.id, name: "Prospect-autorise-QA" },
      { brandId: vincent.brand.id, campaignId: foreignCampaign.id, name: "Prospect-relation-croisee-QA" },
    ] });
    const foreignAsset = await db.contentAsset.create({ data: {
      brandId: foreignBrand.id, title: "Contenu-prive-QA", content: "Contenu privé", scheduledAt: new Date(),
    } });
    await db.contentAsset.create({ data: {
      brandId: vincent.brand.id, title: "Contenu-autorise-QA", content: "Contenu autorisé", scheduledAt: new Date(),
    } });
    for (const page of ["growth-week", "opportunities", "actions", "content", "search", "calendar"]) {
      const response = await get(`/dashboard/${page}?brand=${foreignBrand.id}`, marketingToken);
      assert.equal(response.status, 200, page);
      const body = await response.text();
      assert.doesNotMatch(body, /Contenu-prive-QA|Brand privée QA/);
      if (page === "content" || page === "calendar") assert.match(body, /Contenu-autorise-QA/);
      assert.ok([403, 404].includes((await get(`/dashboard/${page}`, memberToken)).status), page);
    }
    assert.equal((await get(`/dashboard/content/${foreignAsset.id}`, marketingToken)).status, 404);
    const prospects = await get("/dashboard/sales/prospects", salesToken);
    assert.equal(prospects.status, 200);
    const prospectList = await prospects.text();
    assert.match(prospectList, /Prospect-autorise-QA/);
    assert.doesNotMatch(prospectList, /Prospect-prive-QA|Prospect-relation-croisee-QA/);
    assert.equal((await get(`/dashboard/sales/prospects/${foreignProspect.id}`, salesToken)).status, 404);
    assert.equal((await get(`/dashboard/sales/campaigns/${foreignCampaign.id}`, salesToken)).status, 404);
    assert.equal((await get("/dashboard/ads", marketingToken)).status, 403);

    const campaignsHtml = await (await get("/dashboard/sales/campaigns", salesToken)).text();
    const creationForm = campaignsHtml.match(/<form[^>]*>[^]*?<\/form>/g)?.find((html) => html.includes("Create campaign"));
    const creationAction = creationForm?.match(/name="(\$ACTION_ID_[a-f0-9]+)"/)?.[1];
    assert.ok(creationAction);
    const forbiddenWrite = new FormData();
    forbiddenWrite.set(creationAction, "");
    forbiddenWrite.set("brandId", foreignBrand.id);
    forbiddenWrite.set("name", "Ecriture-interdite-QA");
    forbiddenWrite.set("offer", "Offre QA");
    const write = await fetch(origin + "/dashboard/sales/campaigns", {
      method: "POST", headers: { origin: origin!, cookie: `zuri_session=${salesToken}` },
      body: forbiddenWrite, redirect: "manual",
    });
    assert.ok(write.status >= 400);
    assert.equal(await db.salesCampaign.count({ where: { name: "Ecriture-interdite-QA" } }), 0);
    for (const [token, allowed, visible, hidden, denied] of [
      [marketingToken, "/dashboard/capture?brand=" + foreignBrand.id, "Capture-autorisee-QA", "Capture-privee-QA", "/dashboard/sales/campaigns"],
      [salesToken, "/dashboard/sales/campaigns", "Campagne-autorisee-QA", "Campagne-privee-QA", "/dashboard/capture"],
    ]) {
      const page = await get(allowed, token);
      assert.equal(page.status, 200);
      const body = await page.text();
      assert.ok(body.includes(visible));
      assert.ok(!body.includes(hidden));
      for (const path of [denied, "/dashboard/billing", "/dashboard/admin", "/api/google/connect"]) {
        assert.ok([403, 404].includes((await get(path, token)).status), path);
      }
      const overview = await get("/dashboard?brand=" + prolific.brand.id, token);
      assert.equal(overview.status, 200);
      assert.doesNotMatch(await overview.text(), /Prolific QA/);
    }
    assert.match(await (await get("/dashboard/capture", adminToken)).text(), /Capture-privee-QA/);
    assert.match(await (await get("/dashboard/sales/campaigns", adminToken)).text(), /Campagne-privee-QA/);
    assert.equal(await signInWithPassword(adminEmail, "wrong password"), null);
    assert.equal(await sendAccessCode(adminEmail, async () => assert.fail("active account invited")), false);
    const originalLegacySetting = process.env.AUTH_DISABLE_SHARED;
    const legacyToken = await createSessionToken();
    process.env.AUTH_DISABLE_SHARED = "1";
    assert.equal(await resolveSession(legacyToken), null);
    assert.equal((await resolveSession(adminToken))?.admin, true);
    if (originalLegacySetting === undefined) delete process.env.AUTH_DISABLE_SHARED;
    else process.env.AUTH_DISABLE_SHARED = originalLegacySetting;
    const [adminSession, memberSession] = await Promise.all([resolveSession(adminToken), resolveSession(memberToken)]);
    assert.equal(adminSession?.admin, true);
    assert.ok(memberSession?.kind === "personal" && !memberSession.admin && billingAllowed(memberSession));
    const scope = {
      id: vincent.workspace.id,
      companyIds: memberSession.companyIds,
      brandIds: memberSession.brandIds,
    };

    const ownInput = { ...draft, companyId: vincent.company.id, brandId: vincent.brand.id };
    const privateCompany = await saveDraft(vincent.workspace.id, { ...ownInput, companyId: third.id });
    const privateBrand = await saveDraft(vincent.workspace.id, { ...ownInput, brandId: foreignBrand.id });
    const proInput = { ...draft, companyId: prolific.company.id, brandId: prolific.brand.id };
    const proDoc = await saveDraft(prolific.workspace.id, proInput);
    await issueDocument(prolific.workspace.id, proDoc.id, 0);
    const legacy = await db.billingCustomer.create({ data: {
      workspaceId: scope.id, name: "Client historique privé QA", details: draft.customer,
    } });
    await saveCustomer(scope, ownInput.customer, ownInput.companyId, ownInput.brandId);
    assert.equal(await db.billingCustomer.count({ where: customerWhere(scope) }), 1);
    assert.ok(await db.billingCustomer.findUnique({ where: { id: legacy.id } }));
    await assert.rejects(() => saveCustomer(scope, draft.customer, ownInput.companyId, foreignBrand.id), /inaccessible/);
    await assert.rejects(() => saveCustomer(scope, draft.customer, third.id, ownInput.brandId), /inaccessible/);

    const logo = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#422a1b" } }).png().toBuffer();
    const logoForm = new FormData();
    logoForm.set("profile", JSON.stringify({ ...profile, name: vincent.company.name }));
    logoForm.set("prefix", "QA");
    logoForm.set("id", third.id);
    logoForm.set("revision", "0");
    logoForm.set("logo", new File([new Uint8Array(logo)], "logo.png", { type: "image/png" }));
    await assert.rejects(() => saveCompanyForm(scope, logoForm), /inaccessible/);
    logoForm.set("id", "");
    await assert.rejects(() => saveCompanyForm(scope, logoForm), /inaccessible/);
    logoForm.set("id", ownInput.companyId);
    assert.equal((await saveCompanyForm(scope, logoForm)).revision, 1);
    const quote = await saveDraft(scope, { ...ownInput, type: "QUOTE" });
    await issueDocument(scope, quote.id, 0);
    await changeStatus(scope, quote.id, "ACCEPTED", 1);
    const invoice = await copyDocument(scope, quote.id, true);
    assert.equal((await issueDocument(scope, invoice.id, 0)).number, "QA-000001");
    assert.equal(await db.billingDocument.count({ where: documentWhere(scope) }), 2);

    for (const id of [quote.id, invoice.id]) {
      const response = await get(`/dashboard/billing/${id}/pdf?download`, memberToken);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-disposition") ?? "", /^attachment/);
      const pdf = await PDFDocument.load(await response.arrayBuffer());
      assert.ok(pdf.getPage(0).node.Resources()?.lookup(PDFName.of("XObject"), PDFDict)?.entries().length);
    }

    for (const doc of [privateBrand, privateCompany, proDoc]) {
      assert.equal((await get(`/dashboard/billing/${doc.id}/pdf`, memberToken, prolific.workspace.id)).status, 404);
      await assert.rejects(() => previewDocument(scope, doc.id), /introuvable/);
      await assert.rejects(() => saveDraft(scope, ownInput, doc.id, 0), /introuvable/);
      await assert.rejects(() => issueDocument(scope, doc.id, 0), /introuvable/);
      await assert.rejects(() => copyDocument(scope, doc.id, false), /introuvable/);
      await assert.rejects(() => changeStatus(scope, doc.id, "PAID", 0), /introuvable/);
    }
    await assert.rejects(() => saveDraft(scope, { ...ownInput, brandId: foreignBrand.id }), /inaccessible/);
    const billing = await get("/dashboard/billing", memberToken, prolific.workspace.id);
    assert.equal(billing.status, 200);
    const list = await billing.text();
    assert.match(list, /QA-000001/);
    assert.doesNotMatch(list, /Prolific QA|Société privée QA|Brand privée QA/);
    const editor = await get(`/dashboard/billing/${quote.id}`, memberToken);
    assert.equal(editor.status, 200);
    assert.doesNotMatch(await editor.text(), /Client historique privé QA/);
    assert.equal((await get(`/dashboard/billing/companies?company=${third.id}`, memberToken)).status, 404);
    for (const path of ["/dashboard/admin", "/dashboard/brands", "/dashboard/content", "/dashboard/sales", "/api/google/connect", "/api/google/callback"]) {
      assert.ok([403, 404].includes((await get(path, memberToken)).status), path);
    }
    assert.equal((await get("/dashboard/admin", adminToken)).status, 200);
    assert.equal((await get("/dashboard/brands", adminToken)).status, 200);
    assert.equal((await get(`/dashboard/billing/${proDoc.id}/pdf`, adminToken, prolific.workspace.id)).status, 200);
    const sharedOff = process.env.AUTH_DISABLE_SHARED === "1";
    assert.equal((await get("/dashboard", await createSessionToken())).status, sharedOff ? 307 : 200);
    if (sharedOff) {
      assert.doesNotMatch(await (await fetch(origin + "/login")).text(), /Accès administrateur historique/);
      const refused = await submit("/login", { mode: "shared", password: process.env.AUTH_PASSWORD ?? "" });
      assert.equal(refused.headers.get("set-cookie"), null);
      assert.match(await refused.text(), /Mot de passe incorrect/);
    }

    const adminPage = await get(`/dashboard/admin?user=${member.id}`, adminToken);
    const adminAction = (await adminPage.text()).match(
      /name="(\$ACTION_ID_[a-f0-9]+)"[^>]*><label[^>]*>[\s\S]*?name="email"/g,
    )?.at(-1)?.match(/\$ACTION_ID_[a-f0-9]+/)?.[0];
    assert.ok(adminAction);
    const unauthorizedPost = new FormData();
    unauthorizedPost.set(adminAction, "");
    unauthorizedPost.set("command", "disable");
    unauthorizedPost.set("id", member.id);
    const actionResponse = await fetch(origin + "/dashboard/billing", {
      method: "POST",
      headers: { cookie: `zuri_session=${memberToken}`, origin: origin! },
      body: unauthorizedPost,
      redirect: "manual",
    });
    assert.ok(actionResponse.status >= 400 ||
      (actionResponse.status === 303 && /\/dashboard\/billing$/.test(actionResponse.headers.get("location") ?? "")),
    `Unexpected action response: ${actionResponse.status} ${actionResponse.headers.get("location")}`);
    assert.ok(await resolveSession(memberToken));

    await setAccessDisabled(member.id, true);
    assert.equal(await resolveSession(memberToken), null);
    const revoked = await get(`/dashboard/billing/${invoice.id}/pdf`, memberToken);
    assert.equal(revoked.status, 307);
    assert.match(revoked.headers.get("location") ?? "", /\/login$/);
    await setAccessDisabled(member.id, false);
    assert.equal(await resolveSession(memberToken), null);

    const newToken = await login(memberEmail);
    await setAccessDisabled(member.id);
    assert.equal(await resolveSession(newToken), null);
    assert.equal((await db.accessUser.findUniqueOrThrow({ where: { id: member.id } })).disabledAt, null);
    const afterRevocation = await login(memberEmail);
    memberForm.set("id", member.id);
    memberForm.delete("billing");
    await saveAccessUser(memberForm);
    assert.equal(await resolveSession(afterRevocation), null);
    const noModuleToken = await login(memberEmail);
    assert.equal((await get("/dashboard/billing", noModuleToken)).status, 404);
    for (let attempt = 0; attempt < 5; attempt++)
      assert.equal(await signInWithPassword(memberEmail, "invalid password"), null);
    assert.equal(await signInWithPassword(memberEmail, password), null);
    let resetCode = "";
    assert.equal(await sendAccessCode(memberEmail, async (_, value) => { resetCode = value; }, "reset"), true);
    const resetGrant = await redeemAccessCode(memberEmail, resetCode);
    assert.ok(resetGrant);
    const resetPassword = password + " reset";
    const reset = await completePassword(resetGrant, resetPassword);
    assert.ok(reset);
    assert.equal(await resolveSession(noModuleToken), null);
    assert.equal(await signInWithPassword(memberEmail, password), null);
    assert.ok(await signInWithPassword(memberEmail, resetPassword));
    const resetToken = await createSessionToken(reset);
    const changed = await changePersonalPassword(member.id, resetPassword, password);
    assert.ok(changed);
    assert.equal(await resolveSession(resetToken), null);
    const changedToken = await createSessionToken(changed);
    assert.ok(await resolveSession(changedToken));
    await db.accessUser.update({ where: { id: member.id }, data: { expiresAt: new Date(0) } });
    assert.equal(await resolveSession(changedToken), null);
    assert.equal(await sendAccessCode(memberEmail, async () => assert.fail("expired email")), false);
  } finally {
    await db.$disconnect();
  }
});
