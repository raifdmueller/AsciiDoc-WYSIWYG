# ARCH-13: cross-checks the classifier with Ruby Asciidoctor. Reads the JSON of scripts/ruby-oracle.ts
# from stdin; every paragraph listed must be a top-level Asciidoctor paragraph with the same lines that
# renders no markup. Exits 1 on any disagreement.
require 'json'
require 'logger'
gem 'asciidoctor', ENV.fetch('ASCIIDOCTOR_VERSION', '>= 2.0')
require 'asciidoctor'

Asciidoctor::LoggerManager.logger = Logger.new(IO::NULL)
TOP_LEVEL = %i[document preamble section].freeze

files = JSON.parse($stdin.read)
failures = []
paragraphs = 0
files.each do |file|
  doc = Asciidoctor.load(file['source'], safe: :safe, sourcemap: true)
  found = doc.find_by(context: :paragraph).to_h { |p| [p.lineno, p] }
  file['paragraphs'].each do |expected|
    paragraphs += 1
    p = found[expected['line']]
    why =
      if p.nil? then 'no Asciidoctor paragraph on this line'
      elsif !TOP_LEVEL.include?(p.parent.context) then "inside #{p.parent.context}"
      elsif p.lines.map(&:rstrip) != expected['lines'] then "lines differ: #{p.lines.inspect}"
      elsif p.content =~ /<[a-z]/i then "renders markup: #{p.content}"
      end
    failures << "#{file['name']}:#{expected['line']} #{why}" if why
  end
end
puts "Asciidoctor #{Asciidoctor::VERSION} (Ruby): #{files.size} files, #{paragraphs} editable paragraphs, #{failures.size} disagreements"
puts failures
exit(failures.empty? ? 0 : 1)
