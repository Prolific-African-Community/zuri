import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { PDFDocument, PDFDict, PDFName } from "pdf-lib";
import { billingAllowed, redeemAccessCode, resolveSession, sendAccessCode } from "../../lib/access-accounts";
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

  async function login(email: string, viaHttp = false) {
    let code = "";
    assert.equal(await sendAccessCode(email, async (recipient, value) => {
      assert.equal(recipient, email);
      code = value;
    }), true);
    assert.equal(await sendAccessCode(email, async () => assert.fail("duplicate email")), false);
    assert.equal(await redeemAccessCode("wrong@example.test", code), null);
    if (viaHttp) {
      const loginPage = await fetch(origin + "/login");
      const personalForm = (await loginPage.text()).split("</form>")[0];
      const form = new FormData();
      for (const [, name, value] of personalForm.matchAll(/name="(\$ACTION[^"]+)"(?: value="([^"]*)")?/g))
        form.set(name, (value ?? "").replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
      assert.ok([...form.keys()].some((key) => key.startsWith("$ACTION_REF_")));
      form.set("mode", "redeem");
      form.set("email", email);
      form.set("code", code);
      const response = await fetch(origin + "/login", {
        method: "POST", headers: { origin: origin! }, body: form, redirect: "manual",
      });
      assert.equal(response.status, 303);
      assert.match(response.headers.get("location") ?? "", /\/dashboard$/);
      const token = response.headers.get("set-cookie")?.match(/zuri_session=([^;]+)/)?.[1];
      assert.ok(token);
      assert.equal(await redeemAccessCode(email, code), null);
      return decodeURIComponent(token);
    }
    // Two redemptions in parallel can create just one session.
    const raced = await Promise.all([redeemAccessCode(email, code), redeemAccessCode(email, code)]);
    assert.equal(raced.filter(Boolean).length, 1);
    return createSessionToken(raced.find((account) => account !== null)!);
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
      assert.equal((await get(path, memberToken)).status, 403, path);
    }
    assert.equal((await get("/dashboard/admin", adminToken)).status, 200);
    assert.equal((await get("/dashboard/brands", adminToken)).status, 200);
    assert.equal((await get(`/dashboard/billing/${proDoc.id}/pdf`, adminToken, prolific.workspace.id)).status, 200);
    assert.equal((await get("/dashboard", await createSessionToken())).status, 200);

    const adminPage = await get("/dashboard/admin", adminToken);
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
    memberForm.set("id", member.id);
    memberForm.delete("billing");
    await saveAccessUser(memberForm);
    assert.equal(await resolveSession(newToken), null);
    const noModuleToken = await login(memberEmail);
    assert.equal((await get("/dashboard/billing", noModuleToken)).status, 404);
    await db.accessUser.update({ where: { id: member.id }, data: { expiresAt: new Date(0) } });
    assert.equal(await resolveSession(noModuleToken), null);
    assert.equal(await sendAccessCode(memberEmail, async () => assert.fail("expired email")), false);
  } finally {
    await db.$disconnect();
  }
});
