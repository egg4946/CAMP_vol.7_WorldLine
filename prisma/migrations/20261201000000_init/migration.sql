-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "persona_fact_source" AS ENUM ('USER', 'AI_INFERENCE');

-- CreateEnum
CREATE TYPE "persona_fact_status" AS ENUM ('CONFIRMED', 'UNCONFIRMED', 'REJECTED');

-- CreateTable
CREATE TABLE "players" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "players_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "personas" (
    "id" TEXT NOT NULL,
    "player_id" TEXT NOT NULL,
    "occupation" TEXT NOT NULL,
    "interests" TEXT[],
    "values" TEXT[],
    "daily_life" TEXT NOT NULL DEFAULT '',
    "story_preference" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "personas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "persona_facts" (
    "id" TEXT NOT NULL,
    "persona_id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "source" "persona_fact_source" NOT NULL,
    "status" "persona_fact_status" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "persona_facts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "worlds" (
    "id" TEXT NOT NULL,
    "player_id" TEXT NOT NULL,
    "persona_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "premise" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "worlds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "world_nodes" (
    "id" TEXT NOT NULL,
    "world_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "turn" INTEGER NOT NULL,
    "state" JSONB NOT NULL,
    "narrative" TEXT NOT NULL DEFAULT '',
    "choices" JSONB NOT NULL DEFAULT '[]',
    "choice_taken" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "world_nodes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "personas_player_id_idx" ON "personas"("player_id");

-- CreateIndex
CREATE INDEX "persona_facts_persona_id_idx" ON "persona_facts"("persona_id");

-- CreateIndex
CREATE INDEX "worlds_player_id_idx" ON "worlds"("player_id");

-- CreateIndex
CREATE INDEX "world_nodes_world_id_idx" ON "world_nodes"("world_id");

-- CreateIndex
CREATE INDEX "world_nodes_parent_id_idx" ON "world_nodes"("parent_id");

-- AddForeignKey
ALTER TABLE "personas" ADD CONSTRAINT "personas_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "persona_facts" ADD CONSTRAINT "persona_facts_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worlds" ADD CONSTRAINT "worlds_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "worlds" ADD CONSTRAINT "worlds_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "world_nodes" ADD CONSTRAINT "world_nodes_world_id_fkey" FOREIGN KEY ("world_id") REFERENCES "worlds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "world_nodes" ADD CONSTRAINT "world_nodes_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "world_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
