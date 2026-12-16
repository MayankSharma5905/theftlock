-- AlterEnum
ALTER TYPE "CommandType" ADD VALUE 'LOCK';

-- AlterTable
ALTER TABLE "Command" ADD COLUMN     "lockMessage" TEXT,
ADD COLUMN     "lockPhone" TEXT;
