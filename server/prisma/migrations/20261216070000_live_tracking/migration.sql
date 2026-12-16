-- AlterEnum
ALTER TYPE "CommandType" ADD VALUE 'TRACK_START';
ALTER TYPE "CommandType" ADD VALUE 'TRACK_STOP';

-- AlterTable
ALTER TABLE "Device" ADD COLUMN     "trackingUntil" TIMESTAMP(3);
