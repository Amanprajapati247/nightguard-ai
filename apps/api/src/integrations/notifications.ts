import nodemailer from "nodemailer";
import type { AppConfig } from "../config/env.js";

export interface ReportDeliveryResult {
  readonly deliveredChannels: readonly string[];
  readonly errors: readonly string[];
}

export class NotificationDispatcher {
  constructor(
    private readonly config: AppConfig,
    private readonly fetchImpl: typeof fetch = globalThis.fetch
  ) {}

  async dispatchMorningReport(input: {
    title: string;
    executiveSummary: string;
    markdownContent: string;
  }): Promise<ReportDeliveryResult> {
    const deliveredChannels: string[] = ["dashboard", "filesystem"];
    const errors: string[] = [];

    if (this.config.slackWebhookUrl) {
      try {
        const res = await this.fetchImpl(this.config.slackWebhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: `*${input.title}*\n${input.executiveSummary}`
          })
        });
        if (!res.ok) throw new Error(`Slack HTTP ${res.status}`);
        deliveredChannels.push("slack");
      } catch (err) {
        errors.push(`slack: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (this.config.discordWebhookUrl) {
      try {
        const res = await this.fetchImpl(this.config.discordWebhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: `**${input.title}**\n${input.executiveSummary.slice(0, 1800)}`
          })
        });
        if (!res.ok) throw new Error(`Discord HTTP ${res.status}`);
        deliveredChannels.push("discord");
      } catch (err) {
        errors.push(`discord: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (this.config.smtpHost && this.config.reportEmailTo) {
      try {
        const transporter = nodemailer.createTransport({
          host: this.config.smtpHost,
          port: this.config.smtpPort,
          secure: this.config.smtpPort === 465,
          ...(this.config.smtpUser
            ? { auth: { user: this.config.smtpUser, pass: this.config.smtpPass } }
            : {})
        });
        await transporter.sendMail({
          from: this.config.smtpUser || "nightguard@nightguard.local",
          to: this.config.reportEmailTo,
          subject: input.title,
          text: input.markdownContent
        });
        deliveredChannels.push("email");
      } catch (err) {
        errors.push(`email: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return { deliveredChannels, errors };
  }
}
