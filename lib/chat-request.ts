/**
 * The shape of a question sent to /api/chat. Kept apart from the curated
 * knowledge modules so the AI route does not load megabytes of reference data.
 */
import { z } from "zod";
import {
  depthSchema,
  teachingDocumentSchema,
  mapRuntimeSchema,
} from "./teaching";
import { cameraSchema } from "./canvas";
export const modeSchema = z.enum([
  "geographic",
  "hierarchy",
  "relationships",
  "flow",
  "data",
  "compare",
  "timeline",
]);
export const contextSchema = z.object({
  country: z.string().regex(/^[A-Z]{2}$/),
  countryName: z.string().max(120),
  domain: z.enum([
    "government",
    "economy",
    "industry",
    "infrastructure",
    "law",
    "society",
  ]),
  mode: modeSchema,
  selectedEntity: z.string().nullable(),
  visibleEntities: z.array(z.string()).max(2000),
  region: z.string().nullable(),
  camera: cameraSchema.optional(),
  activeLayers: z.array(z.string().max(80)).max(20).optional(),
  selectedLabel: z.string().max(180).nullable().optional(),
  /** How much the lesson should cover; "auto" lets the AI decide. */
  depth: depthSchema.optional(),
  learningMap: mapRuntimeSchema.nullable().optional(),
  learningScene: z
    .object({
      sectionId: z.string().max(80).nullable(),
      actionCursor: z.number().int().nonnegative(),
      checkpoint: z.string().max(300).nullable(),
      branchDepth: z.number().int().min(0).max(3),
    })
    .optional(),
});
export const chatRequestSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  context: contextSchema,
  canvas: teachingDocumentSchema.optional(),
  revision: z.number().int().nonnegative().optional(),
  canvasActive: z.boolean().optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(12000),
      }),
    )
    .max(12),
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;
