/*
  Warnings:

  - A unique constraint covering the columns `[world_id,parent_id,request_id]` on the table `world_nodes` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "time_skip" AS ENUM ('HOURS', 'DAY', 'WEEK', 'MONTH', 'YEAR');

-- AlterTable
ALTER TABLE "personas" ADD COLUMN     "people" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "world_nodes" ADD COLUMN     "request_action" JSONB,
ADD COLUMN     "request_id" TEXT,
ADD COLUMN     "request_time_skip" "time_skip";

-- CreateIndex
CREATE UNIQUE INDEX "world_nodes_world_id_parent_id_request_id_key" ON "world_nodes"("world_id", "parent_id", "request_id");

-- request系3列（request_id・request_action・request_time_skip）は、3つとも null か、3つとも non-null のどちらか
-- （advanceWorldNode の再送判定に使う組。設計書11章。片方だけnullの行を作らせない）
ALTER TABLE "world_nodes" ADD CONSTRAINT "world_nodes_request_fields_consistency" CHECK (
    ("request_id" IS NULL AND "request_action" IS NULL AND "request_time_skip" IS NULL)
    OR
    ("request_id" IS NOT NULL AND "request_action" IS NOT NULL AND "request_time_skip" IS NOT NULL)
);

-- CreateTable
CREATE TABLE "turn_request_locks" (
    "id" TEXT NOT NULL,
    "world_id" TEXT NOT NULL,
    "parent_id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "turn_request_locks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "turn_request_locks_world_id_parent_id_request_id_key" ON "turn_request_locks"("world_id", "parent_id", "request_id");

-- AddForeignKey
ALTER TABLE "turn_request_locks" ADD CONSTRAINT "turn_request_locks_world_id_fkey" FOREIGN KEY ("world_id") REFERENCES "worlds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "turn_request_locks" ADD CONSTRAINT "turn_request_locks_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "world_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
