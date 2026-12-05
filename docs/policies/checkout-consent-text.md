<!--
  COMPLETED HISTORICAL SPEC — implemented July 2026, kept for reference.
  The live policy text is served from the database and is edited through the
  admin panel, or seeded from server/data/defaultPolicies.js.
-->

# Checkout Consent Text

**Last Updated: July 5, 2026**

Ready-to-use consent language for the LIGHT STORE checkout page.

---

## 1. Short Checkbox Text (required checkbox next to the payment button)

> ☐ I have read and agree to the **Terms of Service**, **Refund and Cancellation Policy**, **Privacy Policy**, **Acceptable Use Policy**, **Service and Support Policy**, and **Cookie Policy**.

(Each policy name should be a clickable link to the policy page. Checkout must not proceed unless this box is checked.)

---

## 2. Longer Checkout Disclaimer (displayed above or near the checkbox)

> **Before you pay, please note:** You are purchasing a **digital service** from LIGHT STORE. Work begins after payment is confirmed, and delivery times shown are estimates unless a deadline is expressly guaranteed in writing in your order. Refunds are governed by our Refund and Cancellation Policy — in general, orders can be refunded before work starts, but services already performed or delivered as described are non-refundable. Some services depend on third-party platforms (such as Discord), which LIGHT STORE does not control. By completing this purchase you confirm that the information, requirements, and access you provide are accurate and that you have the right to authorize the work you are ordering. If you have questions before paying, contact us at mastech712@gmail.com.

---

## 3. Individual Acknowledgments

Use these as separate lines, tooltips, or an expandable "What am I agreeing to?" section at checkout. They can also be presented as individual checkboxes if you prefer stronger evidence of consent.

**Digital Service Acknowledgment**
> I understand that I am purchasing a digital service or custom technical work, that no physical product will be shipped, and that delivery occurs through digital channels (such as the website, email, or Discord).

**Refund Acknowledgment**
> I understand that refunds are governed by the Refund and Cancellation Policy: I may cancel for a refund before work starts, but once work has started or the service has been delivered as described, the order is generally non-refundable, and I will contact support before opening any payment dispute.

**Privacy Acknowledgment**
> I understand that my information is collected and used as described in the Privacy Policy, and that payment card numbers are processed by our third-party payment processor (Stripe) and are not stored by LIGHT STORE.

**Third-Party Platform Acknowledgment**
> I understand that some services depend on third-party platforms such as Discord, payment processors, APIs, or external tools, that LIGHT STORE does not control those platforms, and that LIGHT STORE does not guarantee they will remain available, unchanged, or compatible with delivered work.

**Acceptable Use Acknowledgment**
> I agree to use the services in compliance with the Acceptable Use Policy and applicable law, and I understand that violations may result in refusal, suspension, or termination of service without refund.

**Customer Cooperation Acknowledgment**
> I understand that delivery of my order depends on my cooperation, and that delivery or support may be delayed if I do not provide accurate requirements, information, files, permissions, or access needed for the work.

---

## Implementation note

Store the accepted policy versions, timestamp, user ID, order ID, and IP address with each order (see the developer implementation checklist).
