import { useState } from 'react';
import { AppButton } from '@/components/AppButton';
import { SelectionCardGroup } from '@/components/SelectionCardGroup';
import { t } from '../../modules/i18n';
import type { AmblyopiaType } from '../../modules/storage';

interface Props {
    amblyopiaType?: AmblyopiaType;
    onSelect: (amblyopiaType: AmblyopiaType) => void;
}

const AMBLYOPIA_TYPE_OPTIONS: { id: AmblyopiaType; labelKey: string }[] = [
    { id: 'unspecified', labelKey: 'amblyopiaType.unspecified' },
    { id: 'strabismus', labelKey: 'amblyopiaType.strabismus' },
    { id: 'anisometropia', labelKey: 'amblyopiaType.anisometropia' },
    { id: 'mixed', labelKey: 'amblyopiaType.mixed' },
];

export function AmblyopiaTypeStep({
    amblyopiaType = 'unspecified',
    onSelect,
}: Props) {
    const [selected, setSelected] = useState<AmblyopiaType>(amblyopiaType);

    const options = AMBLYOPIA_TYPE_OPTIONS.map(({ id, labelKey }) => ({
        id,
        label: t(labelKey),
    }));
    const needsStrabismusWarning =
        selected === 'strabismus' || selected === 'mixed';

    return (
        <div className="flex flex-col items-center justify-center min-h-screen p-6 space-y-6">
            <div className="text-center space-y-2">
                <h2 className="font-[var(--font-display)] text-2xl font-bold text-[var(--text)] text-balance">
                    {t('amblyopiaType.title')}
                </h2>
                <p className="text-[var(--text-secondary)] text-base">
                    {t('amblyopiaType.subtitle')}
                </p>
            </div>

            <SelectionCardGroup
                options={options}
                selected={selected}
                onSelect={setSelected}
                columns={1}
                className="w-full max-w-md"
            />

            {needsStrabismusWarning && (
                <div
                    role="alert"
                    className="w-full max-w-md p-4 rounded-2xl bg-[var(--warning)]/10 border border-[var(--warning)]/40 space-y-1.5"
                >
                    <p className="text-sm font-semibold text-[var(--warning)]">
                        {t('amblyopiaType.strabismusWarningTitle')}
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                        {t('amblyopiaType.strabismusWarningBody')}
                    </p>
                </div>
            )}

            <AppButton
                variant="cta"
                size="lg"
                onClick={() => onSelect(selected)}
                className="w-full max-w-md"
            >
                {needsStrabismusWarning
                    ? t('amblyopiaType.strabismusContinue')
                    : t('disclaimer.continue')}
            </AppButton>
        </div>
    );
}
