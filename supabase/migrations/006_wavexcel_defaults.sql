-- WaveXcel: rename the default AI interviewer from "Aural" to "Wave".
ALTER TABLE public.interviews ALTER COLUMN "aiName" SET DEFAULT 'Wave';
UPDATE public.interviews SET "aiName" = 'Wave' WHERE "aiName" = 'Aural';
