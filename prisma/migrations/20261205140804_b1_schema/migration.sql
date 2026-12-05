/*
  Warnings:

  - A unique constraint covering the columns `[world_id,parent_id,request_id]` on the table `world_nodes` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "personas" ADD COLUMN     "people" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "world_nodes" ADD COLUMN     "request_action" JSONB,
ADD COLUMN     "request_id" TEXT,
ADD COLUMN     "request_time_skip" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "world_nodes_world_id_parent_id_request_id_key" ON "world_nodes"("world_id", "parent_id", "request_id");
