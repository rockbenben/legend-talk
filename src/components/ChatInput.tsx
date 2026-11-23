import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input, Button } from 'antd';
import { SendOutlined } from '@ant-design/icons';

interface ChatInputProps {
  onSend: (content: string) => void;
  disabled?: boolean;
  /** Overridden in a one-on-one chat, where "steer the discussion" describes a
   *  feature that does not exist — there is only one voice to talk to. */
  placeholder?: string;
  submitLabel?: string;
}

export function ChatInput({ onSend, disabled, placeholder, submitLabel }: ChatInputProps) {
  const { t } = useTranslation();
  const [value, setValue] = useState('');

  const handleSubmit = () => {
    const trimmed = value.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setValue('');
  };

  return (
    <form className="lt-chat-composer" onSubmit={(e) => { e.preventDefault(); handleSubmit(); }}>
      <Input.TextArea
        variant="borderless"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onPressEnter={(e) => {
          if (!e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            handleSubmit();
          }
        }}
        aria-label={placeholder ?? t('chat.inputPlaceholder')}
        placeholder={placeholder ?? t('chat.inputPlaceholder')}
        disabled={disabled}
        autoSize={{ minRows: 1, maxRows: 6 }}
      />
      <Button
        className="lt-main-action"
        type="primary"
        htmlType="submit"
        size="large"
        disabled={disabled || !value.trim()}
        icon={submitLabel ? undefined : <SendOutlined className="rtl:-scale-x-100" />}
      >
        {submitLabel ?? t('chat.send')}
      </Button>
    </form>
  );
}
