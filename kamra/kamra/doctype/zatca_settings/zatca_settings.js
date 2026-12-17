// Copyright (c) 2026, Kamra and contributors
// For license information, please see license.txt

// ZATCA Phase 2: connect the property's EGS unit with a one-time code (OTP)
// from the FATOORA portal. The server makes the key, the CSR, runs ZATCA's
// compliance checks and takes the production certificate in one step.
frappe.ui.form.on("ZATCA Settings", {
	refresh(frm) {
		if (frm.is_new()) return;
		const connected = frm.doc.onboarding_status === "Production CSID";
		frm.add_custom_button(connected ? __("Reconnect to ZATCA") : __("Connect to ZATCA"), () => {
			frappe.prompt(
				[{
					fieldname: "otp", fieldtype: "Data", reqd: 1, label: __("One-time code (OTP)"),
					description: __("FATOORA portal ({0}): Onboard new solution unit/device, then generate the code.",
						[frm.doc.environment || "Sandbox"]),
				}],
				(v) => frappe.call({
					method: "kamra.zatca.egs.onboard",
					args: { property: frm.doc.property, otp: v.otp },
					freeze: true,
					freeze_message: __("Connecting to ZATCA..."),
				}).then((r) => {
					frappe.show_alert({ message: __("Connected to ZATCA"), indicator: "green" });
					frm.reload_doc();
				}).catch(() => frm.reload_doc()),
				__("Connect to ZATCA"),
				__("Connect"),
			);
		});
		if (connected) {
			frm.dashboard.set_headline(
				__("Connected to ZATCA ({0}). Certificate valid until {1}.",
					[frm.doc.environment, frappe.datetime.str_to_user(frm.doc.csid_valid_until)]));
		} else if (frm.doc.onboarding_message) {
			frm.dashboard.set_headline(frm.doc.onboarding_message);
		}
	},
});
