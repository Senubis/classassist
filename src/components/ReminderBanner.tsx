interface ReminderBannerProps {
  reminder?: string;
  visible: boolean;
}

export function ReminderBanner({ reminder, visible }: ReminderBannerProps) {
  if (!visible || !reminder) return null;

  return <div className="reminder-banner">{reminder}</div>;
}
